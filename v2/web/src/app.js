import wqIcon from "../icons/wqki.png";
import cctIcon from "../icons/cct.png";
import lucIcon from "../icons/luc.jpg";
import {Desk,demo,demoRef} from "build:desk";
import {fillTracker,setupChime} from "./fill-audio.js";
import {expiryInfo,timeLeft,priceOffset,pairOptions,samePair} from "./ticket.js";
import {TOKENS,buildTerms,units,ceil,fees,amountOf,percent,priceOf,unitPrice,chartPrice,pricePair,readablePrice,short,addressOf,ZERO,unexpired,TREASURY,EXPLORER} from "./domain.js";
import {createChart} from "./chart.js";
import {mountNodes} from "./node-controls.js";
import {customToken,parseTax} from "./pricing.js";
import {planFunding,reviewFunding,maximumFunding,MAX_ALLOWANCE} from "./funding.js";
import {referencePools,feeEstimates} from "./fee-values.js";
import {settlementToken,requireSettlement} from "./books.js";
import {quoteView,diagnosticView,cctSpotLine,cctPair,cctPriceHint} from "./quote-view.js";

const $=id=>document.getElementById(id);
const txt=(id,value)=>{$(id).textContent=value};
const escape=v=>String(v).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
const icon=name=>'<svg aria-hidden="true"><use href="#'+name+'"/></svg>';
const num=n=>Number(n)!==0 && Number(n)<1e-7?Number(n).toPrecision(5):Number(n).toLocaleString("en-US",{maximumFractionDigits:8});
const label=(v,t)=>units(v,t.decimals)+" "+t.symbol;
const shortVal=(v,t)=>{const s=units(v,t.decimals);return s.length<=10?s:Number(s).toLocaleString("en-US",{maximumSignificantDigits:7})};
const now=()=>Math.floor(Date.now()/1000);
const row=(a,b)=>'<div class="row"><span>'+escape(a)+'</span><b>'+escape(b)+'</b></div>';
const btn=(id,s,cls="primary")=>'<button class="'+cls+'" id="'+id+'">'+escape(s)+'</button>';
const iconMap=new Map([[TOKENS.WQKI.address,wqIcon],[TOKENS.CCT.address,cctIcon],[TOKENS.LUC.address,lucIcon]]);
const coin=t=>{
 if(iconMap.has(t.address))return '<img class="coin logo" src="'+iconMap.get(t.address)+'" alt="" width="32" height="32">';
 if(t.address===TOKENS.USDT.address)return '<i class="coin usdt"><svg viewBox="0 0 30 30"><path fill="#fff" d="M4 4h22v5h-8.4v3.4C24 12.7 29 14 29 16s-5 3.4-11.4 3.7V27h-5.2v-7.3C6 19.4 1 18 1 16s5-3.3 11.4-3.6V9H4zm8.4 9.4C6.7 13.6 3.3 14.7 3.3 16c0 1.4 5.1 2.5 11.7 2.5S26.7 17.4 26.7 16c0-1.3-3.5-2.4-9.1-2.6v3.1h-5.2z"/></svg></i>';
 return '<i class="coin cct">'+escape(t.symbol[0])+'</i>';
};
let desk=new Desk(),from=TOKENS.WQKI,to=TOKENS.USDT,tab="open",market=null,balance=null,terms=null,loading=false,selection=0;
const contractFor=(a=from,b=to)=>desk.contractFor?.(a,b)??desk.contract;
const quoteAsset=o=>{
 const active=o.book?o.quoteFee:!demo;
 const addr=active&&settlementToken(o.from.address,o.to.address);
 return addr&&Object.values(TOKENS).find(t=>t.address===addr);
};
let ref=new URLSearchParams(location.search).get("ref")??(demo?demoRef:"");
let timer,queue=0;
const log=message=>{txt("toast",message);$("toast").hidden=false;clearTimeout(timer);timer=setTimeout(()=>$("toast").hidden=true,4500)};
const ring=setupChime($("sound"),log),newFills=fillTracker();
const expiry=()=>expiryInfo($("expiry").querySelector("input:checked")?.value,now());
function renderExpiry(){
 const info=expiry();
 txt("expiryHint","预计 "+info.until+" 到期 · 北京时间");
 return info;
}
$("expiry").addEventListener("change",renderExpiry);
renderExpiry();
setInterval(()=>{if(!$("modal").open)renderExpiry()},15000);
$("modal").addEventListener("close",renderExpiry);
function modal(title,html){
 txt("modalTitle",title);$("body").innerHTML=html+'<div class="error" id="dialogError" role="alert"></div>';
 if(!$("modal").open)$("modal").showModal();
}
const close=()=>$("modal").close();
$("close").onclick=close;
$("modal").onclick=e=>{if(e.target===$("modal")&&e.clientX<$("modal").getBoundingClientRect().left)close()};
const safe=async fn=>{try{return await fn()}catch(e){const message=e.message||"操作未完成";if($("modal").open)txt("dialogError",message);else log(message)}};
async function busy(fn){
 if(loading)return;loading=true;update();
 try{await safe(fn)}finally{loading=false;update()}
}
function coinPick(t){return coin(t)+'<span class="name">'+escape(t.symbol)+'</span>'+icon("chevron")}
function renderPair(){
 if(!demo){
  const current=contractFor();
  txt("networkStatus","QKI 主网 · "+short(current));
  $("scanLink").href=EXPLORER+"/address/"+current+"?tab=contract";
 }
 renderRates();
 $("sellToken").innerHTML=coinPick(from);$("buyToken").innerHTML=coinPick(to);
 const {base,quote,buy,sell,side}=pricePair(from,to);
 $("pairIcons").innerHTML=coin(base)+coin(quote);txt("pairTitle",base.symbol+" / "+quote.symbol);
 txt("orderTitle",buy?"限价买入 "+base.symbol:sell?"限价卖出 "+base.symbol:"限价挂单");
 txt("amountLabel",buy?"支付金额（含服务费）":"卖出数量");
 $("amount").setAttribute("aria-label",$("amountLabel").textContent+" "+from.symbol);
 txt("priceLabel",buy||sell?side+" · 每枚 "+base.symbol:"限价 · 每 1 "+from.symbol+" 最少收到");
 $("price").setAttribute("aria-label",$("priceLabel").textContent+"（"+quote.symbol+"）");
 txt("priceUnit",quote.symbol);txt("unit",quote.symbol);
 const hint=cctPriceHint(from,to);
 txt("cctPriceHint",hint);
 $("cctPriceHint").hidden=!hint;
 if(hint)$("price").setAttribute("aria-describedby","cctPriceHint");
 else $("price").removeAttribute("aria-describedby");
 $("unit").classList.toggle("usdtUnit",buy||sell);
}
const chart=createChart(desk,demo,()=>safe(refreshMarket));
function ticketDirection(){
 const {buy,sell}=pricePair(from,to);
 $("sides").hidden=!buy&&!sell;
 $("sideBuy").setAttribute("aria-pressed",String(buy));
 $("sideSell").setAttribute("aria-pressed",String(sell));
 $("swap").hidden=buy||sell;
 for(const button of $("offsets").querySelectorAll("button")){
  const delta=button.dataset.offset+"%";
  button.textContent=(buy?"−":"+")+delta;
  button.title="按整笔参考净价"+(buy?"下调":"上调")+delta;
 }
}
let marketNode,historyNode;
const waitingForBlock=()=>!demo&&market?.asOf!=null&&now()-market.asOf>180;
function renderPrice(failed=false){chart.update(market,from,to,failed,marketNode?.client.id)}
if(!demo){
 $("marketNodeBar").hidden=$("historyNodeBar").hidden=false;
 marketNode=mountNodes("market",$("marketNode"),$("marketLatency"),source=>{
  desk.setMarketSource(source);
  market=null;feeMarkets=null;renderPrice();update();
  safe(refreshMarket);
 },()=>!loading);
 historyNode=mountNodes("history",$("historyNode"),$("historyLatency"),source=>{
  desk.setHistorySource(source);safe(refreshOrders);
 },()=>!loading);
 desk.setMarketSource(marketNode.client);
 desk.setHistorySource(historyNode.client);
}
// Tax estimates only live in this tab, scoped by pair, direction and leg.
const manualRates=new Map();
const pairKey=(a,b)=>a.address+"/"+b.address;
function renderRates(){
 const sell=customToken(from),buy=customToken(to);
 const rates=manualRates.get(pairKey(from,to))||{};
 $("manualRates").hidden=!sell&&!buy;
 $("sellRateBox").hidden=!sell;$("buyRateBox").hidden=!buy;
 txt("sellRateLabel",from.symbol+" 卖出税");txt("buyRateLabel",to.symbol+" 买入税");
 $("sellRate").value=rates.sell??"";$("buyRate").value=rates.buy??"";
}
for(const id of ["sellRate","buyRate"])$(id).oninput=()=>{
 manualRates.set(pairKey(from,to),{sell:$("sellRate").value,buy:$("buyRate").value});
 update();
};
let expandedQuote=false,priorDraft="",preview=null,quoteTimer,quoteVersion=0,quotePending=false,quoteError="";
function draft(amount){
 if(terms)return {...terms,from,to};
 // A price is not required to show a quote. Never use these display-only
 // values to submit an order.
 const n=amountOf(amount,from.decimals);
 const parts=$("split").checked?BigInt($("parts").value):1n;
 return {from,to,maker:desk.account,amountIn:n,minFill:ceil(n,parts),minOut:null,referrer:ref||ZERO};
}
function paintPreview(q,error=""){
 const expander=$("pricing").querySelector("details");
 if(expander)expandedQuote=expander.open;
 $("pricing").removeAttribute("aria-busy");
 preview=q;quoteError=error;
 const lot=q?.lots.at(-1);
 const target=lot?.limitPool;
 const implied=target&&!target.variable&&!target.partialTax?target.price:null;
 chart.setTrigger(Number(lot?.trigger||implied||0),pricePair(from,to).buy);
 const spot=!q?cctSpotLine(market,from,to):"";
 $("pricing").hidden=!q&&!error&&!spot;
 if(q)$("pricing").innerHTML=quoteView(q,{open:expandedQuote});
 else $("pricing").innerHTML=(spot?'<div class="poolOnly">'+spot+(!error&&!$("amount").value.trim()?'<small>填写数量后对比未扣费均价和预计净价。'+(!demo&&!desk.account&&from.address===TOKENS.CCT.address?"卖出 CCT 需连接钱包读取税率。":"")+'</small>':'')+'</div>':'')+
  (error?'<div class="estimateNote caution">'+escape(error)+'</div>':"");
 const waiting=waitingForBlock();
 const ready=!waiting&&q?.lots[0]?.out>0n && !q.extra && !q.unknown && !q.unavailable && Number(q.lots[0].netPrice)>0;
 $("atMarket").disabled=loading||!ready;
 for(const b of $("offsets").querySelectorAll("button"))b.disabled=$("atMarket").disabled;
 const blocked=q?.extra && q.lots.every(l=>l.input.extra||l.output?.extra);
 if(blocked)txt("submit","当前转账方式不兼容");
 else txt("submit",loading?"处理中…":!desk.account?"连接钱包":demo?"模拟挂单":"检查并挂单");
 if(waiting&&desk.account&&!loading)txt("submit","等待新区块");
 $("submit").disabled=loading||!!(desk.account&&(waiting||!terms||!$("formError").hidden||!market||blocked||quotePending));
}
function scheduleQuote(amount){
 const id=++quoteVersion;
 clearTimeout(quoteTimer);
 let o;
 try{if(market&&amount)o=draft(amount)}catch{}
 quotePending=!!o;
 if(!o){priorDraft="";paintPreview(null);expandedQuote=false;return}
 const m=market,rates=manualRates.get(pairKey(from,to));
 const delayed=!demo && [from,to].some(t=>[TOKENS.CCT.address,TOKENS.LUC.address].includes(t.address));
 // Keep the quote panel stable during a same-pair refresh. Clear stale
 // results immediately whenever the pair, wallet or input changes.
 const key=[from.address,to.address,desk.account,amount,o.minOut,o.minFill,o.referrer,rates?.sell,rates?.buy].join("|");
 if(preview&&key===priorDraft){
  $("pricing").setAttribute("aria-busy","true");
  $("submit").disabled=$("atMarket").disabled=true;
  for(const b of $("offsets").querySelectorAll("button"))b.disabled=true;
 }else paintPreview(null,delayed?"正在读取本区块税费…":"");
 priorDraft=key;
 const calc=async()=>{
  try{
   const next=await desk.preview(o,m,rates);
   if(id!==quoteVersion)return;
   quotePending=false;paintPreview(next);
  }catch(e){
   if(id!==quoteVersion)return;
   quotePending=false;paintPreview(null,e.message||"试算暂不可用");
  }
 };
 if(delayed)quoteTimer=setTimeout(calc,220);else calc();
}
async function inspectOrder(o){
 const el=$("orderEstimate");
 if(!el)return;
 try{
  const m=await desk.market(o.from,o.to);
  const rates=manualRates.get(pairKey(o.from,o.to));
  let q;
  try{q=await desk.preview(o,m,rates)}
  catch(e){if(!rates)throw e;q=await desk.preview(o,m)}
  if(!el.isConnected)return;
  el.innerHTML=quoteView(q,{remaining:true});
  if(!demo){
   const dest=document.createElement("div");
   dest.textContent="正在试算合约…";el.prepend(dest);
   try{
    const checks=await desk.inspect(o,m,q.lots);
    dest.innerHTML=diagnosticView(q.lots,checks);
   }catch{dest.textContent="合约试算暂不可用，请稍后刷新"}
  }
 }catch{el.textContent="暂时无法读取交易池或税费，请稍后刷新"}
}
let funding=null,feeMarkets=null;
function feeReferences(o,pools=feeMarkets){
 if(!pools||quoteAsset(o))return "";
 const {fee}=fees(o,o.amountIn);
 return '<div class="feeRefs"><strong>服务费参考等值</strong>'+
  feeEstimates(fee,pools).map(r=>row(r.asset.symbol,r.value)).join("")+
  '<small>按直连池现价折算，未扣转账税、兑换费和价格影响。仅收 '+escape(o.from.symbol)+'，不另扣其他代币。</small></div>';
}
const allowanceLabel=(n,t)=>n===MAX_ALLOWANCE?"最大授权":n>(1n<<128n)-1n?
 Number(units(n,t.decimals)).toExponential(5)+" "+t.symbol+"（超大额度）":label(n,t);
function renderFunding(){
 $("funding").hidden=!desk.account;
 $("funding").classList.toggle("short",!!funding?.shortfall);
 const status=!funding?"重新读取授权":funding.shortfall?"原单授权缺口 "+shortVal(funding.shortfall,from):
  funding.count?funding.count+" 笔挂单占用 "+shortVal(funding.reserved,from):
  funding.allowance===MAX_ALLOWANCE?"已最大授权":funding.allowance>(1n<<128n)-1n?"已授权超大额度":"剩余授权 "+shortVal(funding.allowance,from);
 txt("reserved",status+" "+from.symbol);
 $("feeRefs").hidden=$("feeDetails").hidden||!terms;
 $("feeRefs").innerHTML=terms?feeReferences({...terms,from,to}):"";
}
function fundingRows(f,a){
 return row("钱包余额",label(f.walletBalance??f.balance,a))+(f.otherReserved?row("其他合约预留",label(f.otherReserved,a)):"")+row(f.count+" 笔有效挂单",label(f.reserved,a))+
  row("还可挂单",label(f.free,a))+row("当前授权",allowanceLabel(f.allowance,a))+
  (f.shortfall?row("旧单授权缺口",label(f.shortfall,a)):f.allowance===MAX_ALLOWANCE?"":row("未占用授权",allowanceLabel(f.unused,a)));
}
function signatureInfo(plan,a){
 if(!plan.steps.length)return '<div class="positive">现有授权足够，无需再次授权。</div>';
 return row("新授权总额",allowanceLabel(plan.target,a))+
  (plan.maximum?'<div class="maxNotice">授权对象为通用限价合约。最大授权覆盖当前和以后转入的 '+escape(a.symbol)+'，额度远超本单所需。即使取消挂单签名、撤单或到期，授权仍会保留。可在「授权管理」中撤销。</div>':"")+
  (plan.steps.length===2?'<div class="caution">需先清零，再授权新总额。期间原单暂时无法成交。如果中途退出，请在授权管理中补足额度。</div>':
  '<div class="positive">授权后单独确认挂单，剩余额度可复用。</div>');
}
async function manageFunding(a,address){
 if(loading||!desk.account)return;
 modal("授权管理",'<div id="manageFunding">正在核对 '+escape(a.symbol)+' 挂单和授权…</div>');
 const box=$("manageFunding");
 const chosen=address??contractFor(a,to);
 const f=await desk.funding(a,to,chosen);
 if(!box.isConnected||!$("modal").open)return;
 if(from.address===a.address&&chosen===contractFor()){funding=f;balance=f.free;update()}
 const canRestore=f.shortfall>0n&&f.balance>=f.reserved;
 const plan=canRestore?planFunding(f):null;
 box.innerHTML=row("卖出币种",a.symbol)+fundingRows(f,a)+
  '<p>同一合约内卖出同一代币的订单共享授权。不同合约须分别授权，预留的未成交量共用钱包余额。撤单或到期后，请在钱包检查剩余额度。</p>'+
  (demo?"":row("代币合约",a.address)+row("授权对象",chosen))+
  (canRestore?signatureInfo(plan,a)+btn("restore",demo?"模拟补足原单授权":"仅补足原单授权"):
   f.balance<f.reserved?'<div class="caution">钱包余额不足以覆盖原单，请先核对剩余数量。</div>':
   '<div class="positive">当前授权已覆盖现有挂单。</div>')+
  (!demo&&chosen===desk.contract&&f.allowance>0n?btn("revokeApproval","撤销此币种授权","secondary"):"");
 if($("revokeApproval"))$("revokeApproval").onclick=()=>{
  modal("撤销 "+a.symbol+" 授权",row("钱包地址",f.owner)+row("代币合约",a.address)+row("授权对象",chosen)+
   row("当前授权",allowanceLabel(f.allowance,a))+row("新授权","0 "+a.symbol)+
   '<p>仅清零该代币对通用限价合约的授权，需支付网络费。已有挂单不会被撤掉，在重新授权前无法成交。重新授权后，未过期的挂单仍可能成交。</p>'+
   btn("confirmRevoke","在钱包确认撤销授权"));
  $("confirmRevoke").onclick=()=>busy(async()=>{
   await desk.revoke(a,f);
   close();log(a.symbol+" 授权已清零");await refresh();
  });
 };
 if(canRestore)$("restore").onclick=()=>busy(async()=>{
  close();
  try{await desk.restore(a,plan,log);log("已核对原单授权，未新增挂单")}
  finally{await refresh()}
 });
}
$("funding").onclick=()=>safe(()=>manageFunding(from));
function reviewBox(o){
 return '<section class="reviewFunding"><strong>多单授权 · '+escape(o.from.symbol)+'</strong><div id="reviewPlan">正在读取授权和余量…</div></section>';
}
async function reviewOrder(o,button){
 const el=$("reviewPlan");
 button.disabled=true;
 try{
  const f=await desk.funding(o.from,o.to);
  if(!el.isConnected||!$("modal").open)return;
  const initial=planFunding(f,o.amountIn);
  if(!demo&&(f.book!==desk.contract||f.owner!==desk.account||f.token!==o.from.address))throw Error("授权对象或钱包已变化，请重新核对");
  const offerMax=!demo&&initial.steps.length>0;
  const allowCustom=f.allowance<f.balance && initial.required<f.balance;
  const choices=[...(offerMax?[["maximum","最大授权"]]:[]),["exact","按需授权"],...(allowCustom?[["custom","自定额度"]]:[])];
  let mode=offerMax?"maximum":"exact";
  el.innerHTML=row("原单剩余",label(f.reserved,o.from))+row("本次新增",label(o.amountIn,o.from))+
   row("合计需要",label(initial.required,o.from))+row("当前授权",allowanceLabel(f.allowance,o.from))+
   (offerMax?row("授权对象",f.book):"")+
   (choices.length>1?'<div role="group" aria-label="授权方式" class="approvalModes">'+
    choices.map(([id,title])=>'<button type="button" id="auth-'+id+'" aria-pressed="'+(mode===id)+'">'+title+'</button>').join("")+'</div>':"")+
   (allowCustom?'<div id="customApproval" hidden><label for="authCap">自定授权总额，含已有挂单和本次订单</label>'+
    '<input id="authCap" autocomplete="off" inputmode="decimal" maxlength="64" class="field" placeholder="输入授权总额">'+
    '<small>最多 '+escape(label(f.balance,o.from))+'。如要降低已有授权，请先在授权管理中撤销。</small></div>':"")+
   '<div id="signSteps" aria-live="polite"></div>';
  const input=$("authCap"),steps=$("signSteps");
  const calculate=()=>{
   try{
    if(mode==="custom"&&!input.value.trim())throw Error("请输入自定授权总额");
    const plan=mode==="maximum"?maximumFunding(f,o.amountIn):
     reviewFunding(f,o.amountIn,o.from,mode==="custom"?input.value:"");
    if(plan.custom&&plan.target<f.allowance)throw Error("当前授权已更高。降低授权请先撤销原额度。");
    button.plan=plan;
    steps.innerHTML=signatureInfo(plan,o.from);
    button.disabled=false;
    const prefix=plan.steps.length===2?"先清零，再":"";
    button.textContent=demo?"确认模拟挂单":!plan.steps.length?"仅确认挂单":
     prefix+(plan.maximum?"最大授权并挂单":"授权并挂单");
   }catch(e){
    button.plan=null;button.disabled=true;
    steps.innerHTML='<span class="errorText">'+escape(e.message)+'</span>';
   }
  };
  if(choices.length>1)for(const [id] of choices)$("auth-"+id).onclick=()=>{
   mode=id;
   for(const [key] of choices)$("auth-"+key).setAttribute("aria-pressed",String(key===mode));
   if(input)$("customApproval").hidden=mode!=="custom";
   calculate();
  };
  if(input)input.oninput=calculate;
  calculate();
 }catch(e){if(el.isConnected)el.textContent=e.message||"授权读取失败，请刷新"}
}

function update(){
 const a=$("amount").value.trim(),p=$("price").value.trim();
 $("price").classList.toggle("longPrice",p.length>12);
 $("amount").classList.toggle("longPrice",a.length>10);
 $("priceCaption").hidden=p.length<=19;
 txt("exactPrice",p);
 const split=$("split").checked;
 $("parts").hidden=!split;
 txt("refText",ref?(demo&&ref===demoRef?"示例邀请人":short(ref)):"未填写");
 txt("balance",balance===null?"—":num(units(balance,from.decimals)));
 terms=null;let warning="";
 try{
  terms=buildTerms({amount:a,price:p,from,to,ref,outputFee:!demo&&requireSettlement(from.address,to.address)===to.address,maker:desk.account,maxParts:split?Number($("parts").value):1});
  if(balance!==null && balance<terms.amountIn)warning="扣除同币种未成交量后，可挂单余额不足";
  if(desk.account&&!funding)warning="未能核实余额及已有挂单，请刷新授权管理";
 }catch(e){if(a&&p)warning=e.message}
 try{for(const rate of Object.values(manualRates.get(pairKey(from,to))||{}))parseTax(rate)}
 catch(e){warning=e.message}
 txt("receive",terms?units(terms.minOut,to.decimals):"—");
 $("receive").title=$("receive").value;
 $("receive").classList.toggle("precise",$("receive").value.length>12);
 const luc=[from,to].some(t=>t.address===TOKENS.LUC.address);
 $("taxInfo").hidden=!luc&&!(demo&&cctPair(from,to));
 txt("taxInfo",demo?"模拟税率只用于演示，不代表链上税率。":luc?"LUC 可能额外扣款，实际能否成交以合约检查为准。":"");
 $("splitNote").hidden=!split || !terms;
 if(terms)txt("splitNote",(pricePair(from,to).buy?"每笔至少支付 ":"每笔至少卖出 ")+shortVal(terms.minFill,from)+" "+from.symbol+"，优先尝试整单");
 txt("formError",warning);$("formError").hidden=!warning;
 if(terms){
  const f=fees(terms,terms.amountIn);
  const settlement=quoteAsset({from,to});
  txt("feeValue",settlement?settlement.symbol+" 结算":label(f.fee,from));
  $("feeDetails").innerHTML=settlement?row("结算币种",settlement.symbol)+row("成交费率","1%，有邀请人时其中 0.2% 归邀请人、0.8% 归平台"):row("平台",label(f.platform,from))+row("邀请人",label(f.reward,from))+row("扣除服务费后",label(f.net,from))+(split?row("最小单笔",label(terms.minFill,from)):"");
 }else{txt("feeValue","—");txt("feeDetails","请填写数量与价格")}
 renderFunding();scheduleQuote(a);
 $("max").disabled=balance===null;
 for(const b of $("pct").children)b.disabled=balance===null;
}
async function refreshMarket(){
 const key=++queue;
 const a=from,z=to;
 marketNode?.measure();
 const [p,b]=await Promise.allSettled([desk.market(a,z),desk.account?desk.funding(a,z):null]);
 if(key!==queue)return;
 market=p.status==="fulfilled"?p.value:null;funding=b.status==="fulfilled"?b.value:null;
 if(market&&!demo){
  const tip=market.source?.tip;
  if(tip?.number===market.block)market.asOf=Number(BigInt(tip.timestamp));
  else market=null;
 }
 $("waitingNote").hidden=!waitingForBlock();
 if(waitingForBlock())txt("waitingNote","最近区块 #"+Number(BigInt(market.block))+" · "+new Date(market.asOf*1000).toLocaleTimeString("zh-CN",{timeZone:"Asia/Shanghai",hour12:false})+" 北京时间。当前只展示该区块的报价，新区块出现后自动刷新。");
 balance=funding?.free??null;
 feeMarkets=null;
 if(market&&!quoteAsset({from:a,to:z})){
  const reference=market;
  referencePools(a,z,reference,(x,y,block)=>desk.market(x,y,block,reference)).then(pools=>{
   if(key===queue){feeMarkets=pools;renderFunding()}
  });
 }
 if(!market)log(p.status==="fulfilled"?"节点正在更新，请稍后刷新行情":/Failed to fetch|Load failed|NetworkError/i.test(p.reason?.message??"")?"暂时无法读取行情，请检查网络或切换行情节点":p.reason?.message||"无直连交易池");
 if(b.status==="rejected")log("余额查询失败，请检查网络");
 renderPrice(p.status==="rejected");update();
}
async function refreshOrders(){
 historyNode?.measure();await desk.sync();checkFills();renderOrders();
}
async function refresh(){
 await Promise.all([refreshMarket(),refreshOrders()]);
}
async function changePair(a,b){
 if(loading)return;
 if(!demo)requireSettlement(a.address,b.address);
 selection++;from=a;to=b;market=null;balance=null;funding=null;feeMarkets=null;
 $("price").value="";$("amount").value="";
 renderPair();ticketDirection();renderPrice();renderOrders();update();
 await refreshMarket();
 if(market && demo){
  const spot=chartPrice(market,from,to);
  $("price").value=String(Number((pricePair(from,to).buy?spot/1.01296:spot*1.01296).toPrecision(5)));
  $("amount").value=from===TOKENS.USDT?"25":"1000";update();
 }
}
function pairPicker(){
 const options=pairOptions(desk.tokens);
 modal("切换交易对",'<input id="pairSearch" class="field" type="search" autocomplete="off" placeholder="搜索代币名称或合约地址" aria-label="搜索交易对"><div class="markets">'+
  options.map(({base,quote},i)=>{
   const current=samePair(from,to,base,quote);
   return '<button class="marketChoice" data-market="'+i+'" aria-pressed="'+current+'"><span>'+coin(base)+coin(quote)+'</span><span>'+escape(base.symbol)+' <em>/ '+escape(quote.symbol)+'</em><small>'+escape(short(base.address))+'</small></span>'+(current?'<b>当前</b>':icon("chevron"))+'</button>';
  }).join("")+'</div><p id="noPair" hidden>没有匹配的交易对</p>'+
  (demo?'':'<p>自定义代币可在挂单区点选卖出或到账币种，再输入合约地址。</p>'));
 const buttons=[...$("body").querySelectorAll("[data-market]")];
 $("pairSearch").oninput=()=>{
  const term=$("pairSearch").value.replace(/\s/g,"").toLowerCase();
  buttons.forEach((btn,i)=>{
   const {base,quote}=options[i];
   btn.hidden=![base.symbol+"/"+quote.symbol,base.address,quote.address].some(k=>k.toLowerCase().includes(term));
  });
  $("noPair").hidden=buttons.some(b=>!b.hidden);
 };
 buttons.forEach((btn,i)=>btn.onclick=()=>safe(async()=>{
  const {base,quote}=options[i];close();
  if(samePair(from,to,base,quote))return;
  if(pricePair(from,to).buy&&pricePair(quote,base).buy)await changePair(quote,base);
  else await changePair(base,quote);
 }));
}
function picker(selling){
 const tokens=desk.tokens;
 modal(selling?"选择卖出代币":"选择买入代币",
  tokens.map((t,i)=>'<button class="tokenLine" data-index="'+i+'">'+coin(t)+'<span>'+escape(t.symbol)+'<small>'+escape(short(t.address))+'</small></span></button>').join("")+
  (demo?'<p>预览提供四种模拟代币。实盘构建支持输入 QKI 代币合约地址。</p>':'<p>新单必须有一边是 USDT 或 WQKI。两者互换以 USDT 结算。自定义代币请核对地址和代币税。</p><input id="custom" class="field" placeholder="0x…" aria-label="代币合约地址">'+btn("add","读取代币")));
 const choose=async t=>{
  const other=selling?to:from;
  if(!demo&&t.address!==other.address)requireSettlement(t.address,other.address);
  close();
  if(t.address===(selling?to:from).address)await changePair(to,from);
  else if(t.address!==(selling?from:to).address)await changePair(selling?t:from,selling?to:t);
 };
 for(const el of $("body").querySelectorAll("[data-index]"))el.onclick=()=>safe(()=>choose(tokens[+el.dataset.index]));
 if(!demo)$("add").onclick=()=>safe(async()=>{await choose(await desk.token($("custom").value))});
}
function referral(){
 modal("设置邀请人",'<p>'+(demo?"模拟示例按卖出币返佣。":"新单按 USDT 或 WQKI 计费。用结算币支付时按支付总额计算，收到结算币时按池子转出总额计算。两币互换时以 USDT 结算。")+'邀请人分得计费金额的 0.2%，已含在 1% 服务费中。留空时平台收取全部服务费。</p><input class="field" id="refField" autocomplete="off" aria-label="邀请人地址" placeholder="QKI 钱包地址 · 可选">'+btn("saveRef","确认邀请人")+btn("clearRef","不使用邀请人","secondary")+(demo?btn("sampleRef","使用示例邀请人","secondary"):""));
 $("refField").value=ref;
 const apply=v=>{ref=v;close();update()};
 $("saveRef").onclick=()=>safe(()=>{
  const input=$("refField").value.trim();if(!input)return apply("");
  let v;try{v=addressOf(input)}catch{throw Error("请核对邀请人地址")}
  if(v===desk.account || v===ZERO || v===desk.contract || v===contractFor())throw Error("请选择有效的其他钱包");
  apply(v);
 });
 $("clearRef").onclick=()=>apply("");
 if(demo)$("sampleRef").onclick=()=>apply(demoRef);
}
function explain(){
 const cctHelp=cctPair(from,to)?'<b>CCT 价格怎么算？</b><p>'+escape(cctPriceHint(from,to))+'池价取交易前的储备比例。未扣费价按本笔数量试算，已经考虑交易对池价的影响。预计净价还计入 CCT 转账税、0.3% 池费和 1% 服务费。限价对应池价由你填的净限价反推。</p>'+
  (from.address===TOKENS.CCT.address&&to.address===TOKENS.USDT.address?'<p>举例，卖出 1,000 CCT，未扣费均价为 0.015 USDT。若最终收到 10.5 USDT，每枚实收 10.5 ÷ 1,000 = 0.0105 USDT，较未扣费价低 30%。差幅随数量、池子深度和税率变化。</p>':"")+
  '<p>卖出时按钱包地址查税，买入时按池子地址查税。动态税率可能变化。若无法核实，页面保留未扣费参考价，预计净价显示为横线。</p>':"";
 modal("交易与费用说明",cctHelp+'<b>USDT 计价</b><p>页面按 USDT 计价时，买卖都填每枚的 USDT 价格。买入填最高买价，按支付总额除以实际到账数量计算。卖出填最低卖价，按实际到账 USDT 除以卖出总量计算。两种价格都包含服务费和代币税的影响。最低到账按代币最小单位向上取整。</p><b>按实际到账判断限价</b><p>卖出数量含服务费。每次成交，钱包实际收到的买入代币都要达到该笔限价。池内价格仅供参考，兑换手续费、代币税与价格影响都会改变实际到手数量。</p><b>如何看触发池价</b><p>比较的是同一交易池的价格。预计实收价按本笔卖出总量计算，已扣服务费、池内费用和可估算的代币税。金色虚线对应最小可拆单或整笔的预计触发池价。池子深度或税率变化后需重新试算。</p><b>代币税</b><p>LUC 额外扣款可能使合约无法执行。自定义税率只用于本页试算，不会改变合约限价或授权金额。</p><b>仅在成交时扣费</b><p>主网新单需包含 USDT 或 WQKI，两者互换用 USDT 结算。买入时从支付预算扣费，卖出时从池子转出的结算币扣费。邀请奖励按结算币累计，由本人分币领取。历史奖励保留在原合约，普通旧单仍按卖出币直接分账。旧单的例子：卖出 1,000 个代币时，服务费为 10 个。有邀请人时平台得 8 个，邀请人得 2 个，剩余 990 个直接从钱包转给池子。没有邀请人时平台得 10 个。转账税可能减少各方实收。</p><b>自动拆单</b><p>优先尝试整单。整单不满足限价时，寻找符合限价的部分。最多 5 笔代表每笔至少卖出总量的五分之一。余量小于最小单笔时不会强行成交。</p><b>多笔挂单和授权</b><p>可按不同价格分别挂单。同一合约中卖出同一代币的订单共享授权。新旧合约的授权分开，但占用同一钱包余额，可用余额会减去未成交余量。主网新单的现有授权不足时，默认选择最大授权，也可以改为按需授权或自定额度。最大授权覆盖以后转入的同币种，撤单和到期后仍然有效，用户可在授权管理中撤销。授权不足时先清零再重设，期间原单暂停成交。中途取消可用授权管理补足。旧合约的手续费折算金额只供参考。</p><b>撤单</b><p>资金保留在钱包。实盘由下单钱包支付授权、挂单及撤单 Gas，执行钱包支付成交 Gas。撤单仅取消剩余数量，代币授权需单独撤销。到价后仍受可用余额、网络与池子深度影响。</p>'+(demo?"":row("平台收款",TREASURY)+row("限价合约",contractFor())));
}
async function invite(history=false){
 if(!desk.account){await connect();if(!desk.account)return}
 if(demo){
  modal("邀请奖励",'<p>预览中使用虚拟奖励，不会发起交易。</p>'+btn("useExample","设置示例邀请人"));
  $("useExample").onclick=()=>{ref=demoRef;close();$("feeDetails").hidden=false;$("feeToggle").setAttribute("aria-expanded","true");update();document.body.classList.remove("showOrders");mobileSection(false);$("orderPanel").scrollIntoView({behavior:"smooth"})};
  return;
 }
 const url=new URL(location.href);url.search="";url.hash="";url.searchParams.set("ref",desk.account);
 modal("邀请奖励",'<input readonly class="field" id="link" aria-label="个人邀请链接">'+btn("copy","复制邀请链接")+
  '<div class="rewardSwitch" role="group" aria-label="奖励来源">'+
  '<button id="newRewards" aria-controls="rewardView">新合约</button><button id="pastRewards" aria-controls="rewardView">历史奖励</button></div>'+
  '<section id="rewardView"></section>');
 $("link").value=url.href;$("copy").onclick=()=>safe(async()=>{await navigator.clipboard.writeText(url.href);txt("copy","已复制")});
 $("newRewards").onclick=()=>safe(()=>showRewards(false));
 $("pastRewards").onclick=()=>safe(()=>showRewards(true));
 await showRewards(history);
}
async function showRewards(history){
 const {target,records,warning}=desk.rewardPage(history);
 $("newRewards").setAttribute("aria-pressed",String(!history));
 $("pastRewards").setAttribute("aria-pressed",String(history));
 const notice=warning?'<p role="status">'+escape(warning)+'的奖励记录暂时无法更新，请稍后刷新。</p>':"";
 const lines=records.map(r=>row((r.accrued?(history?"CCT 旧单入账":"入账"):"普通旧单已分账")+" · "+short(r.hash),label(r.amount,r.asset))).join("");
 $("rewardView").innerHTML='<h3>'+(history?"CCT 旧合约可领取":"可领取奖励")+'</h3>'+
  '<section id="claimPanel" aria-live="polite">正在读取可领取余额…</section>'+
  '<p>'+(history?"CCT 旧奖励按币种领取。普通旧单已在成交时分账，无需领取。":"奖励按 USDT 和 WQKI 分别领取。")+'领取需支付 QKI 网络费。</p>'+
  '<h3>成交奖励记录</h3>'+notice+(lines?'<p>记录包含已领取的奖励。</p>'+lines:warning?"":"<p>暂无奖励记录</p>");
 // Each switch replaces this node. Ignore replies from a previous view.
 const panel=$("claimPanel");
 try{
  const claims=await desk.claimables(target);
  if(!panel.isConnected)return;
  panel.innerHTML=claims.map(({asset,amount,unavailable},i)=>row(asset.symbol,unavailable?"暂时无法核对":label(amount,asset))+
   (amount?btn("claim"+i,"领取 "+asset.symbol,"secondary"):"")).join("");
  for(const [{asset,amount,book,source},i] of claims.map((x,i)=>[x,i]))if(amount)$("claim"+i).onclick=()=>{
   modal("确认领取 "+asset.symbol,row("来源",source)+row("合约地址",book)+row("当前可领取（以签名时链上余额为准）",label(amount,asset))+row("收款钱包",desk.account)+
    '<p>领取仅限本人，需在钱包确认交易。不会新增订单或授权。</p>'+btn("confirmClaim","在钱包确认领取"));
   const confirm=$("confirmClaim");
   confirm.onclick=()=>busy(async()=>{
    await desk.claim(asset,book);
    log(asset.symbol+" 领取已确认");
    if(confirm.isConnected&&$("modal").open)await invite(history);
   });
  };
 }catch(e){if(panel.isConnected)panel.textContent="当前无法核对可领取余额："+e.message;}
}
async function connect(){
 if(desk.account){
  const rows=await Promise.all(desk.tokens.map(async t=>row(t.symbol,units(await desk.balance(t),t.decimals))));
  modal(demo?"模拟钱包":"我的钱包",(demo?'<p>本次预览使用虚拟余额，重置或刷新后恢复初始数据。</p>':row("QKI 地址",desk.account))+rows.join("")+btn("inviteBtn","邀请奖励","secondary"));
  $("inviteBtn").onclick=()=>safe(invite);return;
 }
 await desk.connect();txt("accountLabel",short(desk.account));await refresh();
}
function priceRow(o,entered){
 const {side,unit}=pricePair(o.from,o.to);
 return row(side,(entered??readablePrice(priceOf(o,o.from,o.to)))+" "+unit);
}
function executionPrice(o,part,out){
 const {unit}=pricePair(o.from,o.to);
 return readablePrice(unitPrice(part,out,o.from,o.to))+" "+unit;
}
function summary(o){
 const f=fees(o,o.amountIn);
 const settlement=quoteAsset(o);
 return row(pricePair(o.from,o.to).buy?"支付总额":"卖出总额",label(o.amountIn,o.from))+row("最低到账",label(o.minOut,o.to))+(settlement?
  row("服务费","按成交计费基数的 1% · "+settlement.symbol):row("整单服务费",label(f.fee,o.from))+row("其中平台",label(f.platform,o.from))+row("其中返给邀请人",label(f.reward,o.from)))+row(pricePair(o.from,o.to).buy?"单笔最小支付":"单笔最小卖出",label(o.minFill,o.from));
}
function submit(){
 if(!desk.account)return busy(connect);
 if(waitingForBlock()){log("等待新区块，暂不使用旧报价挂单");return}
 if(!terms || loading || !market || quotePending || $("submit").disabled)return;
 const o={...terms,from,to},{duration,label:durationLabel,until}=renderExpiry();
 const current=selection;
 modal("确认"+(demo?"模拟":"限价")+"挂单",priceRow(o,$("price").value.trim())+summary(o)+feeReferences(o)+
  (preview?quoteView(preview):'<div class="estimateNote caution">'+escape(quoteError||"无法估算税费，请自行核实")+'</div>')+
  row("有效期",durationLabel)+row("预计到期（北京时间）",until)+
  (demo?"":'<p>实际到期时间以提交挂单时的链上时间为准。</p>')+
  (o.referrer!==ZERO?row("邀请人",o.referrer):"")+
  (demo?'<p>只使用模拟余额。达标后会直接模拟成交，未达标的部分将保留。</p>':row("合约",contractFor(o.from,o.to))+row("卖出代币",from.address)+row("买入代币",to.address)+'<p>请核对代币、授权上限和钱包显示的 Gas。撤单后如需清除授权，请在钱包单独操作。</p>')+
  reviewBox(o)+btn("confirmOrder","正在核对授权…"));
 const confirm=$("confirmOrder");
 reviewOrder(o,confirm);
 confirm.onclick=()=>busy(async()=>{
  if(!confirm.plan||confirm.disabled)return;
  if(waitingForBlock())throw Error("等待新区块，请关闭后刷新报价再确认");
  if(current!==selection)throw Error("交易对已更改，请重新检查");
  close();
  const {from:a,to:b,...data}=o;
  let placed;
  try{placed=await desk.place(data,a,b,duration,log,confirm.plan)}
  catch(error){await refreshMarket().catch(()=>{});throw error}
  tab="open";let outcome;
  if(demo)outcome=await desk.match(placed,"normal");
  if(outcome&&!placed.remaining)tab="history";
  const note=outcome?"已卖出 "+shortVal(outcome.part,a)+" "+a.symbol+"，到账 "+shortVal(outcome.out,b)+" "+b.symbol:demo?"已模拟挂单，当前价格未达标。可在下方模拟部分或全部成交。":"挂单已上链";
  txt("result",note);log(note);
  await refresh();
  if(matchMedia("(max-width:900px)").matches){document.body.classList.add("showOrders");mobileSection(true);window.scrollTo({top:0,behavior:"smooth"})}
  else $("orders").scrollIntoView({block:"nearest",behavior:"smooth"});
 });
}
function detail(o){
 const sold=o.amountIn-o.remaining;
 const active=unexpired(o,now());
 modal("订单详情",row("交易方向",o.from.symbol+" → "+o.to.symbol)+priceRow(o)+
  (active?'<section id="orderEstimate" aria-live="polite">正在查询当前池价…</section>'+(!demo?btn("reloadQuote","刷新订单和试算","secondary"):""):"")+
  summary(o)+row("累计卖出",label(sold,o.from))+row("实际到账",label(o.received,o.to))+(sold&&o.received?row("成交均价",executionPrice(o,sold,o.received)):"")+row(o.cancelled?"已撤销数量":"未成交数量",label(o.remaining,o.from))+row("到期时间",new Date(o.deadline*1000).toLocaleString("zh-CN"))+
  (o.referrer!==ZERO?row("邀请人",o.referrer):"")+o.fills.map((f,i)=>'<hr style="border:0;border-top:1px solid #314150"><b>第 '+(i+1)+' 笔</b>'+row("卖出",label(f.part,o.from))+row("实收",label(f.out,o.to))+row("成交价",executionPrice(o,f.part,f.out))+row("服务费",label(f.fee,f.feeAsset??o.from))+row("邀请奖励",label(f.reward,f.feeAsset??o.from))+(f.hash?'<a target="_blank" rel="noopener" class="positive" href="'+EXPLORER+'/tx/'+escape(f.hash)+'">查看交易</a>':"")).join("")+
  (active?btn("manageThis","管理 "+o.from.symbol+" 授权","secondary"):"")+
  (demo&&unexpired(o,now())?btn("chooseThis","对本单模拟行情"):""));
 if(active){
  inspectOrder(o);
  $("manageThis").onclick=()=>safe(()=>manageFunding(o.from,o.book));
 }
 if($("reloadQuote"))$("reloadQuote").onclick=()=>safe(async()=>{
  const refreshButton=$("reloadQuote");
  refreshButton.disabled=true;
  try{
   await desk.sync();checkFills();renderOrders();
   if(!refreshButton.isConnected || !$("modal").open)return;
   const next=desk.orders.find(x=>x.id===o.id&&x.book===o.book);
   if(!next)throw Error("订单暂未同步，请稍后刷新");
   detail(next);
  }finally{refreshButton.disabled=false}
 });
 if($("chooseThis"))$("chooseThis").onclick=()=>{desk.orders=[o,...desk.orders.filter(x=>x!==o)];close();tab="open";renderOrders();log("已选中 "+o.id)};
}
function cancel(o){
 modal("确认撤单",priceRow(o)+row("取消剩余数量",label(o.remaining,o.from))+row("已到账",label(o.received,o.to))+
 '<p>已成交部分保持不变。'+(demo?"撤单不会产生费用。":"撤单需要 Gas，原有授权将保留。")+'</p>'+btn("confirmCancel","确认撤单"));
 $("confirmCancel").onclick=()=>busy(async()=>{close();await desk.cancel(o);log("已撤销剩余挂单");txt("result","剩余委托已撤销。");await refresh()});
}
function opens(){return desk.orders.filter(o=>unexpired(o,now()))}
function checkFills(){
 const added=newFills(desk);
 if(added){ring();if(!demo)log("发现 "+added+" 笔新成交，可在成交明细中查看")}
}
function renderOrders(){
 const open=opens();txt("count",open.length);txt("mobCount",open.length);$("mobCount").hidden=open.length===0;
 for(const b of document.querySelectorAll("[data-tab]"))b.classList.toggle("chosen",b.dataset.tab===tab);
 const isFill=tab==="fills";
 const all=isFill?desk.orders.flatMap(o=>o.fills.map(f=>({o,f})).reverse()):(tab==="open"?open:desk.orders.filter(o=>!open.includes(o))).map(o=>({o}));
 const rows=$("onlyPair").checked?all.filter(({o})=>samePair(o.from,o.to,from,to)):all;
 $("pairFilter").hidden=!desk.account||(!all.length&&!$("onlyPair").checked);
 txt("filterText",$("onlyPair").checked?$("pairTitle").textContent+" · "+rows.length+" 笔":"共 "+all.length+" 笔");
 const headings=isFill?["交易对","卖出数量","实际到账","服务费",""]:["交易对 / 数量","净限价","成交进度","状态",""];
 let html='<div class="listRow listHead">'+headings.map(s=>'<span>'+s+'</span>').join("")+'</div>';
 rows.forEach(({o,f},i)=>{
  const ratio=percent(o.amountIn-o.remaining,o.amountIn),active=unexpired(o,now());
  const status=o.cancelled?"已撤单":!o.remaining?"已成交":!active?"已过期":ratio>0?"部分成交":"待成交";
  const {side,quote,unit}=pricePair(o.from,o.to);
  const rate=f?unitPrice(f.part,f.out,o.from,o.to):priceOf(o,o.from,o.to);
  html+='<div class="listRow"><button data-info="'+i+'"><strong>'+escape(o.from.symbol+' → '+o.to.symbol)+'</strong><small>'+escape(f?readablePrice(rate,true)+" "+unit:shortVal(o.amountIn,o.from)+" "+o.from.symbol)+'</small></button>';
  if(f)html+='<span data-label="卖出数量">'+shortVal(f.part,o.from)+'</span><span>'+escape(shortVal(f.out,o.to)+" "+o.to.symbol)+'</span><span>费 '+escape(label(f.fee,f.feeAsset??o.from))+'</span>';
  else html+='<span data-label="'+side+'" title="'+escape(rate+" "+unit)+'">'+escape(readablePrice(rate,true))+' <small class="priceCoin">'+escape(quote.symbol)+'</small></span><div>'+ratio+'%<div class="progress"><i style="width:'+ratio+'%"></i></div></div><span class="'+(o.cancelled?"":active&&!ratio?"caution":"positive")+'">'+status+'</span>';
  html+=!f&&active?'<div class="orderActions"><button class="review" data-info="'+i+'">试算</button><button data-cancel="'+i+'">撤单</button></div></div>':'<button data-info="'+i+'">详情</button></div>';
 });
 $("list").innerHTML=(desk.syncWarning?'<div class="estimateNote caution">'+escape(desk.syncWarning)+'订单暂不可读；请刷新，不要重复挂单。</div>':"")+(rows.length?html:'<div class="empty">'+(!desk.account?"连接钱包后查看委托":isFill?"暂无成交明细":tab==="open"?"当前没有待成交挂单":"暂无历史订单")+'</div>');
 for(const e of $("list").querySelectorAll("[data-info]"))e.onclick=()=>detail(rows[+e.dataset.info].o);
 if(!rows.length&&all.length)$("list").querySelector(".empty").textContent="该交易对暂无记录，取消筛选可查看全部";
 for(const e of $("list").querySelectorAll("[data-cancel]")){
  const order=rows[+e.dataset.cancel].o;
  const hint=document.createElement("small");
  hint.className="ttl";hint.textContent=timeLeft(order.deadline-now());
  hint.title=new Date(order.deadline*1000).toLocaleString("zh-CN");
  e.parentElement.previousElementSibling.append(hint);
 }
 for(const e of $("list").querySelectorAll("[data-cancel]"))e.onclick=()=>cancel(rows[+e.dataset.cancel].o);
 if(demo){
  txt("scenarioLabel",open.length?open[0].id+" · 剩余 "+shortVal(open[0].remaining,open[0].from)+" "+open[0].from.symbol:"暂无挂单");
  for(const b of document.querySelectorAll(".scenarios button"))b.disabled=!open.length;
 }
}
async function scenario(kind){
 const o=opens()[0];if(!demo||!o)return;
 const result=await desk.match(o,kind);
 let note="未成交。当前报价、余额或允许拆单的最小数量未满足条件。";
 if(result){
  note=(o.remaining?"部分成交":"本单已成交")+" · 卖出 "+shortVal(result.part,o.from)+" "+o.from.symbol+"，实收 "+shortVal(result.out,o.to)+" "+o.to.symbol+"，服务费 "+shortVal(result.fee,o.from)+" "+o.from.symbol;
  if(result.reward)note+="，其中邀请人得 "+shortVal(result.reward,o.from)+" "+o.from.symbol;
  if(!o.remaining)tab="history";
 }
 txt("result",note);await refresh();
}
$("account").onclick=()=>busy(connect);$("helpButton").onclick=$("termsHelp").onclick=explain;
$("inviteNav").onclick=$("mobileInvite").onclick=()=>safe(invite);
$("tradeNav").onclick=()=>$("orderPanel").scrollIntoView({block:"nearest",behavior:"smooth"});
$("refButton").onclick=referral;
$("feeToggle").onclick=()=>{const details=$("feeDetails");details.hidden=!details.hidden;$("feeToggle").setAttribute("aria-expanded",String(!details.hidden));renderFunding()};
$("reset").onclick=()=>{modal("重置模拟环境","<p>恢复初始挂单和虚拟余额，清除本次预览的模拟交易记录。</p>"+btn("doReset","重置模拟数据"));$("doReset").onclick=()=>{close();location.reload()}};
$("tokenTitle").onclick=pairPicker;
$("sellToken").onclick=()=>picker(true);$("buyToken").onclick=()=>picker(false);
$("onlyPair").onchange=renderOrders;
for(const id of ["sideBuy","sideSell"])$(id).onclick=()=>safe(()=>{
 if($(id).getAttribute("aria-pressed")!=="true")return changePair(to,from);
});
$("swap").onclick=()=>safe(()=>changePair(to,from));
$("submit").onclick=submit;
const fillLimit=offset=>safe(()=>{
 if(waitingForBlock())return log("请等待新区块后再使用参考净价");
 if(quotePending||!market||!preview||$("atMarket").disabled||preview.market!==market)return;
 const raw=preview.lots[0].netPrice;
 const price=offset?priceOffset(raw,offset,pricePair(from,to).buy):raw;
 if(!price || price.length>58 || Number(price)<=0)throw Error("数量或精度超出范围，无法使用参考净价");
 $("price").value=price;update();
});
$("atMarket").onclick=()=>fillLimit(0);
for(const b of $("offsets").querySelectorAll("button"))b.onclick=()=>fillLimit(Number(b.dataset.offset));
const pct=value=>{if(balance!==null){$("amount").value=units(balance*BigInt(value)/100n,from.decimals);update()}};
$("max").onclick=()=>pct(100);$("pct").onclick=e=>{if(e.target.dataset.percent)pct(e.target.dataset.percent)};
for(const id of ["amount","price","split","parts"])$(id).oninput=update;
for(const e of document.querySelectorAll("[data-tab]"))e.onclick=()=>{tab=e.dataset.tab;renderOrders()};
$("refresh").onclick=()=>busy(async()=>{await refresh();log("已刷新订单")});
if(demo){
 $("amount").value="1000";$("price").value="0.025";
 for(const [id,kind] of [["testQuote","normal"],["thin","thin"],["full","full"]])$(id).onclick=()=>busy(()=>scenario(kind));
 setInterval(renderOrders,15000);
}else{
 $("notice").hidden=$("lab").hidden=true;
 document.querySelector(".workspace").style.marginTop="16px";
 txt("networkStatus","QKI 主网 · "+short(desk.contract));txt("accountLabel","连接钱包");
 txt("security","资金留在钱包 · 成交时按限价校验实收");
 $("atMarket").title="按当前整笔预估实收价填写，含服务费、池内费用和已知税费";
 setInterval(()=>{if(!loading&&!$("modal").open)safe(refresh)},15000);
}
function mobileSection(order){
 $("goTrade").toggleAttribute("aria-current",!order);
 $("goOrders").toggleAttribute("aria-current",order);
}
$("goTrade").onclick=()=>{document.body.classList.remove("showOrders");mobileSection(false);window.scrollTo({top:0,behavior:"smooth"})};
$("goOrders").onclick=()=>{document.body.classList.add("showOrders");mobileSection(true);window.scrollTo({top:0,behavior:"smooth"});safe(refresh)};
$("goInvite").onclick=()=>safe(invite);
if(!demo){$("scanLink").href=EXPLORER+"/address/"+desk.contract+"?tab=contract";$("scanLink").hidden=false}
renderPair();ticketDirection();renderOrders();update();safe(refresh);
