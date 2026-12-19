import {TOKENS,units,pricePair,unitPrice,chartPrice} from "./domain.js";

const cct=TOKENS.CCT.address.toLowerCase();
const isCct=t=>t.address.toLowerCase()===cct;
export const cctPair=(a,b)=>isCct(a)||isCct(b);

export function cctPriceHint(a,b){
 if(!cctPair(a,b))return "";
 if(isCct(a))return "卖出 CCT 时，限价填扣费后每枚至少要收到的 "+b.symbol+"。";
 if(pricePair(a,b).buy)return "买入 CCT 时，限价填计入税费后每枚最多愿意支付的 USDT。";
 return "买入 CCT 时，限价填每 1 "+a.symbol+" 扣费后至少要收到的 CCT 数量。";
}

// Display-only comparison for the same order size. Removing all fees
// leaves a constant-product swap at the pre-transfer pool reserves.
function feeFreeOutput(part,{rin,rout}){
 return part>0n&&rin>0n&&rout>0n?part*rout/(rin+part):0n;
}
export function cctBeforeFeePrice(part,m,from,to){
 if(!cctPair(from,to))return null;
 const received=feeFreeOutput(part,m);
 return received>0n?unitPrice(part,received,from,to):null;
}

// Compare the same size in the actual limit-price direction. A USDT buy
// divides the fixed spend by the received CCT, so the denominator changes.
export function priceGap(noFee,out,buy){
 if(!(noFee>0n)||!(out>0n))return "—";
 const n=buy?noFee-out:out-noFee,d=buy?out:noFee;
 if(!n)return "持平";
 const bps=((n<0n?-n:n)*10000n+d/2n)/d;
 return (n<0n?"低":"高")+(bps===0n?"不足 0.01%":"约 "+units(bps,2)+"%");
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
function cctNetLine(l,a,b){
 if(l.out==null||l.netPrice==null)return "";
 const {buy,unit}=pricePair(a,b);
 const payment=amount(l.part,a),received=amount(l.out,b);
 const calc=buy?"支付 "+payment+" ÷ 预计到账 "+received:"预计到账 "+received+" ÷ "+(isCct(a)?"卖出 ":"支付 ")+payment;
 return '<div class="cctMath">'+esc(calc)+' <b>≈ '+esc(value(l.netPrice,buy)+" "+unit)+'</b></div>';
}
function cctRates(l,from){
 const t=isCct(from)?l.input:l.output;
 const tax=t?.bps==null||t.unavailable?"CCT 税率待核实":(t.source==="demo"?"模拟 ":"")+"CCT "+(isCct(from)?"卖出税 ":"买入税 ")+pct(t.bps);
 return note(tax+" · 池费 0.3% · 服务费 1%","cctRates");
}
function cctSteps(l,a,b){
 const selling=isCct(a),buy=pricePair(a,b).buy;
 const fee=l.outputFee?"池子转出 "+b.symbol+" 后，再从中扣除 1% 服务费。":
   "先从支付总额中扣除 1% 服务费，余下的 "+a.symbol+" 用于兑换。";
 const tax=selling?"CCT 扣除转账税后进入池子。":"池子转出的 CCT 扣除转账税后才到钱包。";
 const swap="池子先用实际入池量 × 99.7% 得到计价数量。池子转出量 ≈ 输出币储备 × 计价数量 ÷（输入币储备 + 计价数量）。";
 return note((l.outputFee?tax+swap+fee:fee+(selling?tax+swap:swap+tax))+
  (buy?"每枚成本 = 支付总额 ÷ 到账 CCT。":"净价 = 到账 "+b.symbol+" ÷ 支付 "+a.symbol+"。"))+
  note("差幅对比同一数量的未扣费均价和预计净价。各项费用的计算基数不同，不能把费率直接相加。实际成交价以钱包到账为准。");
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
 return '<div class="estimateBreak"><strong>'+esc(heading)+'</strong>'+lines.join("")+
  (cctPair(a,b)?cctNetLine(l,a,b):"")+'</div>';
}
// Fee-free spot and the pool price implied by a custom net limit must not be
// confused with today's fee-free execution *average* for this order size.
export function cctSpotLine(m,a,b){
 if(!m||(!isCct(a)&&!isCct(b)))return "";
 const price=unitPrice(m.rin,m.rout,a,b);
 const {unit,buy}=pricePair(a,b);
 return '<div class="poolSpot"><span>当前池价（未扣费）</span><b>'+esc(value(price,buy))+' <small>'+esc(unit)+'</small></b></div>';
}
function limitView(q,title){
 const {lots,from,to,market}=q;
 const {buy,unit}=pricePair(from,to);
 const partial=lots.some(l=>l.limitPool?.partialTax),variable=lots.some(l=>l.limitPool?.variable);
 const heading=partial?"未计 CCT 税":variable?"按当前税率":"估算";
 const noteText=partial?"仅计入服务费、池费和价格影响。CCT 转账税未核实，不能据此判断成交。":
  variable?"税率或结算随池价变化，仅按当前区块反推。":"按当前深度反推，实际成交仍以钱包净到账为准。";
 const columns=lots.map((l,i)=>{
  const p=l.limitPool?.price;
  const side=buy?"≤":"≥";
  const description=p?(l.trigger?"预计触发池价 ":"参考池价 ")+side+" "+p+" "+unit:"当前数据不足";
  return '<div class="poolPoint"><span>'+(i?"最小拆单":title)+' · '+esc(unit)+'</span><b aria-label="'+esc(description)+'">'+
    (p?'<em>'+side+'</em> '+esc(value(p,!buy)):"—")+'</b></div>';
 }).join("");
 return '<section class="limitPool" aria-label="限价对应的未扣费池价"><div class="poolTitle"><strong>限价对应池价（未扣费）</strong>'+
  '<span class="'+(partial||variable?'poolWarn':'')+'">'+heading+'</span></div><div class="poolPoints">'+columns+'</div>'+
  cctSpotLine(market,from,to)+'<p>'+(lots.some(l=>l.limitPool)?noteText:"当前数据不足，无法反推对应池价。")+'</p></section>';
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
 const hasCct=cctPair(a,b);
 const showLimit=hasCct&&!!full.required;
 const beforeFees=hasCct?lots.map(l=>cctBeforeFeePrice(l.part,m,a,b)):[];
 const showBeforeFee=beforeFees.some(p=>p!=null);
 const table=(lots.some(l=>l.out!=null)||showBeforeFee)?'<div class="estimateGrid '+(lots.length===1?'single':'')+'">'+
  tableRow(hasCct?(isCct(a)?"卖出 CCT":"支付 "+a.symbol):buy?"支付 USDT":"卖出数量",lots,(l,i)=>(i?"最小 ":title+" ")+value(units(l.part,a.decimals)),"lotLabel")+
  tableRow(hasCct?(buy?"预计买入净价":sell?"预计卖出净价":"预计实收净价"):(buy?"预计买入价":sell?"预计卖出价":"预计实收价"),lots,l=>value(l.netPrice,buy),"netPrice")+
  (showBeforeFee?tableRow("未扣费价",lots,(_,i)=>value(beforeFees[i],buy),"beforeFeePrice"):"")+
  (showBeforeFee&&lots.some(l=>l.out>0n)?tableRow("相对未扣费价",lots,l=>priceGap(feeFreeOutput(l.part,m),l.out,buy),"cctGap"):"")+
  (hasCct&&lots.some(l=>l.out!=null)?tableRow("预计到账 "+b.symbol,lots,l=>l.out==null?"—":value(units(l.out,b.decimals)),"cctOut"):"")+
  (hasCct?"":tableRow(buy?"触发池价 ≤":"触发池价 ≥",lots,l=>value(l.trigger,!buy),"triggerPrice"))+'</div>':"";
 const explanation=(showBeforeFee?note("未扣费价不含服务费、池内交易费或代币税，仍计入本笔的价格影响，不作为成交依据。"):"")+
  (taxNotes.length?note(taxNotes.join(" · "),full.input.cost||full.output?.cost?"caution":""):"")+
  (warning&&!showLimit?note(warning,"caution"):"")+(q.settling&&!q.unavailable?note("已计入结算预览，分账累积的税费可能影响结果。"):"")+(q.manual?note("手填税率仅用于估算，合约仍按实际到账校验。"):"");
 const detail='<details class="estimateDetails"'+(open?" open":"")+'><summary>'+(hasCct?"价格怎么算？查看试算明细":"试算明细")+'</summary>'+
  (hasCct?explanation+cctSteps(full,a,b):"")+
  lots.map((l,i)=>breakdown(l,q,i?"最小拆单":title)).join("")+
  (hasCct?note("当前池价取交易前的储备比例。"+(showLimit?"限价对应池价由你填写的净限价和本笔数量反推。":"")):note((buy?"买入价按支付的 USDT 总额除以实际到账数量计算。":"")+"含 1% 服务费、池内 0.3% 交易费和价格影响。触发池价按当前深度与税率估算。"))+
  (m.block?note("区块 "+Number(BigInt(m.block))):"")+'</details>';
 if(hasCct){
  const headline='<div class="estimateTop"><strong>CCT 扣费前后</strong><span>'+esc(unit)+'</span></div>';
  const tax=isCct(a)?full.input:full.output;
  const caution=tax?.dynamic||tax?.linked||tax?.settling?note((isCct(a)?"按卖出钱包":"按交易池地址")+"查询，税率或结算可能随区块变化。","caution"):"";
  return '<div class="estimate cctEstimate">'+headline+table+cctRates(full,a)+
   (full.netPrice!=null?cctNetLine(full,a,b):"")+caution+message(q)+
   detail+'</div>'+
   (showLimit?limitView(q,title):'<div class="poolOnly">'+cctSpotLine(m,a,b)+'</div>');
 }
 return '<div class="estimate">'+intro+table+explanation+message(q)+detail+'</div>';
}
export function diagnosticView(lots,checks){
 return '<div class="diagnostic"><strong>合约只读试算</strong>'+
  lots.map((l,i)=>item(i?"最小拆单":"剩余整笔",checks[i])).join("")+'</div>';
}
