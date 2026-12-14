import {TOKENS,units,pricePair,unitPrice,chartPrice} from "./domain.js";

const cct=TOKENS.CCT.address.toLowerCase();
const isCct=t=>t.address.toLowerCase()===cct;

// Display-only comparison for the same order size. Removing all fees
// leaves a constant-product swap at the pre-transfer pool reserves.
export function cctBeforeFeePrice(part,{rin,rout},from,to){
 if((!isCct(from)&&!isCct(to))||part<=0n||rin<=0n||rout<=0n)return null;
 const received=part*rout/(rin+part);
 return received>0n?unitPrice(part,received,from,to):null;
}

const esc=v=>String(v).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
const amount=(v,asset)=>units(v,asset.decimals)+" "+asset.symbol;
const pct=bps=>units(bps,2)+"%";
const value=(x,up=false)=>{
 if(x==null)return "—";
 const n=Number(x);
 if(!Number.isFinite(n))return "—";
 if(n!==0&&(n<1e-7||n>=1e8))return n.toExponential(5);
 return n.toLocaleString("en-US",{maximumSignificantDigits:7,roundingMode:up?"ceil":"trunc"});
};
const item=(key,v)=>'<div class="breakItem"><span>'+esc(key)+'</span><b>'+esc(v)+'</b></div>';
const note=(v,kind="")=>'<div class="estimateNote '+kind+'">'+esc(v)+'</div>';
function legTax(t){
 if(t.source==="demo")return "模拟税 "+pct(t.bps);
 if(t.source==="manual")return "手填税 "+pct(t.bps);
 if(t.source==="plain")return "";
 return (t.dynamic?"动态税 ":"转账税 ")+pct(t.bps);
}
function message(q){
 const full=q.lots[0],small=q.lots[1];
 if(q.unavailable)return note(q.unavailable,"caution");
 if(q.extra){
  const extra=full.input.extra||full.output?.extra;
  return note(full.input.extra?"卖出 LUC 还会额外扣 "+units(extra,3)+" LUC，合约无法按此数量执行。":"池子转出 LUC 时会被额外扣款，兑换可能失败。","errorText");
 }
 if(q.unknown)return note("自定义代币税率未知。可在交易页为同一交易对填写税率，免税请填 0。","caution");
 const last=small??full;
 if(last.out==null)return note("本区块未能估算净价","caution");
 if(!full.required)return note("输入净限价，查看预计触发池价");
 if(full.meets)return note("整笔预计达标，仍需以合约执行为准","positive");
 if(small?.meets)return note("最小拆单预计达标，整笔仍未达标","positive");
 return note((small?"最小单":"整笔")+"还差 "+amount(last.required-last.out,q.to),"caution");
}
function tableRow(key,lots,format,cls=""){
 return '<div class="estimateRow '+cls+'"><span>'+esc(key)+'</span>'+lots.map((l,i)=>'<b>'+esc(format(l,i))+'</b>').join("")+'</div>';
}
function breakdown(l,q,heading){
 const a=q.from,b=q.to;
 const lines=[item("卖出数量",amount(l.part,a)),item("服务费（含邀请奖励）",l.fee==null?"按成交结算":amount(l.fee,l.feeAsset??a))];
 if(l.input.cost!=null && l.input.source!=="plain")lines.push(item("卖出"+legTax(l.input),amount(l.input.cost,a)));
 if(l.credit!=null)lines.push(item("预计入池",amount(l.credit,a)),item("池子转出",amount(l.gross,b)));
 if(l.output?.cost!=null && l.output.source!=="plain")lines.push(item("买入"+legTax(l.output),amount(l.output.cost,b)));
 if(l.out!=null)lines.push(item("预计到账",amount(l.out,b)));
 if(l.required)lines.push(item("最低到账",amount(l.required,b)));
 if(l.required && l.out!=null && l.out<l.required)lines.push(item("距离最低到账还差",amount(l.required-l.out,b)));
 return '<div class="estimateBreak"><strong>'+esc(heading)+'</strong>'+lines.join("")+'</div>';
}
export function quoteView(q,{remaining=false,open=false}={}){
 const {market:m,lots,from:a,to:b}=q;
 const {buy,sell,unit}=pricePair(a,b);
 const full=lots[0],title=remaining?"剩余整笔":"整笔";
 const taxNotes=[];
 for(const [t,what] of [[full.input,"卖出"],[full.output,"买入"]]){
  if(t?.bps!=null&&t.source!=="plain"&&!t.extra)taxNotes.push(what+legTax(t));
 }
 if(full.input.cost>0n && full.credit!=null)taxNotes.push("预计入池 "+value(units(full.credit,a.decimals))+" "+a.symbol);
 const warning=q.linked?"税率随本池价格变化，无法给出固定触发价。":q.settling?"本次卖出可能触发税费结算，池价会变化。":
  q.dynamic?"动态税按当前区块试算，实际税率可能变化。":"";
 const intro='<div class="estimateTop"><span>池价 <strong>'+esc(value(Number(chartPrice(m,a,b).toPrecision(7))))+'</strong></span><span>'+esc(unit)+'</span></div>';
 const hasCct=isCct(a)||isCct(b);
 const beforeFees=hasCct?lots.map(l=>cctBeforeFeePrice(l.part,m,a,b)):[];
 const showBeforeFee=beforeFees.some(p=>p!=null);
 const table=(lots.some(l=>l.out!=null)||showBeforeFee)?'<div class="estimateGrid '+(lots.length===1?'single':'')+'">'+
  tableRow(buy?"支付 USDT":"卖出数量",lots,(l,i)=>(i?"最小 ":title+" ")+value(units(l.part,a.decimals)),"lotLabel")+
  tableRow(hasCct?(buy?"预计买入净价":sell?"预计卖出净价":"预计实收净价"):(buy?"预计买入价":sell?"预计卖出价":"预计实收价"),lots,l=>value(l.netPrice,buy),"netPrice")+
  (showBeforeFee?tableRow("未扣费价",lots,(_,i)=>value(beforeFees[i],buy),"beforeFeePrice"):"")+
  tableRow(buy?"触发池价 ≤":"触发池价 ≥",lots,l=>value(l.trigger,!buy),"triggerPrice")+'</div>':"";
 const explanation=(showBeforeFee?note("未扣费价不含服务费、池内交易费或代币税，仍计入本笔的价格影响，不作为成交依据。"):"")+
  (taxNotes.length?note(taxNotes.join(" · "),full.input.cost||full.output?.cost?"caution":""):"")+
  (warning?note(warning,"caution"):"")+(q.settling&&!q.unavailable?note("已计入结算预览，分账累积的税费可能影响结果。"):"")+(q.manual?note("手填税率仅用于估算，合约仍按实际到账校验。"):"");
 const detail='<details class="estimateDetails"'+(open?" open":"")+'><summary>试算明细</summary>'+
  lots.map((l,i)=>breakdown(l,q,i?"最小拆单":title)).join("")+
  note((buy?"买入价按支付的 USDT 总额除以实际到账数量计算。":"")+"含 1% 服务费、池内 0.3% 交易费和价格影响。触发池价按当前深度与税率估算。"+(full.outputFee?" 新版 CCT 卖单按实际输出扣费，不显示固定触发池价。":"")+"")+
  (m.block?note("区块 "+Number(BigInt(m.block))):"")+'</details>';
 return '<div class="estimate">'+intro+table+explanation+message(q)+detail+'</div>';
}
export function diagnosticView(lots,checks){
 return '<div class="diagnostic"><strong>合约只读试算</strong>'+
  lots.map((l,i)=>item(i?"最小拆单":"剩余整笔",checks[i])).join("")+'</div>';
}
