import wqIcon from "../icons/wqki.png";
import cctIcon from "../icons/cct.png";
import lucIcon from "../icons/luc.jpg";
import {Desk,demo,demoRef} from "build:desk";
import {TOKENS,buildTerms,units,ceil,fees,quote,amountOf,percent,priceOf,short,addressOf,ZERO,unexpired,TREASURY,EXPLORER} from "./domain.js";
import {draw,mockSeries} from "./chart.js";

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
let desk=new Desk(),from=TOKENS.WQKI,to=TOKENS.USDT,span=24,series=[],tab="open",market=null,balance=null,terms=null,loading=false,selection=0;
let ref=new URLSearchParams(location.search).get("ref")??(demo?demoRef:"");
let timer,queue=0;
const log=message=>{txt("toast",message);$("toast").hidden=false;clearTimeout(timer);timer=setTimeout(()=>$("toast").hidden=true,4500)};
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
 $("sellToken").innerHTML=coinPick(from);$("buyToken").innerHTML=coinPick(to);
 $("pairIcons").innerHTML=coin(from)+coin(to);txt("pairTitle",from.symbol+" / "+to.symbol);
 txt("priceLabel","限价 · 每 1 "+from.symbol+" 最少收到");txt("priceUnit",to.symbol);txt("unit",to.symbol);
}
function renderPrice(){
 if(!market){txt("spot","—");$("change").hidden=true;series=[]}
 else{
  txt("spot",num(market.spot));
  if(demo)series=mockSeries(market.spot,span);
  else{series.push({v:market.spot,t:Date.now()});if(series.length>250)series.shift()}
  const rate=(market.spot/series[0].v-1)*100;
  txt("change",(rate>=0?"+":"")+rate.toFixed(2)+"%");$("change").classList.toggle("down",rate<0);$("change").hidden=series.length<2;
 }
 redraw();
}
function redraw(){
 draw($("chart"),series,Number($("price").value),span,demo);
 const n=series.length;
 if(n>1){
  const l=Math.min(...series.map(p=>p.v)),h=Math.max(...series.map(p=>p.v));
  const pts=series.filter((p,i)=>i%Math.max(1,Math.floor(n/27))===0||i===n-1);
  $("spark").innerHTML='<polyline stroke="currentColor" stroke-width="2" fill="none" points="'+pts.map((p,i)=>((60*i/(pts.length-1))+2).toFixed(2)+','+(24-20*(p.v-l)/(h-l||1)).toFixed(2)).join(" ")+'"/>';
 }else $("spark").innerHTML='<use href="#chartMark" x="35" width="24" height="24"/>';
}
$("expandChart").onclick=()=>{
 const expanded=$("marketPanel").classList.toggle("expanded");
 $("expandChart").setAttribute("aria-expanded",String(expanded));
 $("expandChart").setAttribute("aria-label",expanded?"收起行情图":"展开行情图");
 redraw();
};
new ResizeObserver(redraw).observe($("chart"));
function update(){
 const a=$("amount").value.trim(),p=$("price").value.trim();
 const split=$("split").checked;
 $("parts").hidden=!split;
 txt("refText",ref?(demo&&ref===demoRef?"示例邀请人":short(ref)):"未填写");
 txt("balance",balance===null?"—":num(units(balance,from.decimals)));
 terms=null;let warning="";
 try{
  terms=buildTerms({amount:a,price:p,from,to,ref,maker:desk.account,maxParts:split?Number($("parts").value):1});
  if(balance!==null && balance<terms.amountIn)warning="当前卖出余额不足";
 }catch(e){if(a&&p)warning=e.message}
 txt("receive",terms?units(terms.minOut,to.decimals):"—");
 $("receive").title=$("receive").value;
 const taxed=from.address===TOKENS.CCT.address || to.address===TOKENS.CCT.address;
 $("taxInfo").hidden=!taxed;
 $("splitNote").hidden=!split || !terms;
 if(terms)txt("splitNote","每笔至少卖出 "+shortVal(terms.minFill,from)+" "+from.symbol+"，优先尝试整单");
 txt("formError",warning);$("formError").hidden=!warning;
 if(terms){
  const f=fees(terms,terms.amountIn);
  txt("feeValue",label(f.fee,from));
  $("feeDetails").innerHTML=row("平台",label(f.platform,from))+row("邀请人",label(f.reward,from))+row("进入交易池前",label(f.net,from))+(split?row("最小单笔",label(terms.minFill,from)):"");
 }else{txt("feeValue","—");txt("feeDetails","请填写数量与价格")}
 txt("submit",loading?"处理中…":!desk.account?"连接钱包":demo?"模拟挂单":"检查并挂单");
 $("submit").disabled=loading||!!(desk.account&&(!terms||warning||!market));
 $("atMarket").disabled=!market;
 $("max").disabled=balance===null;
 for(const b of $("pct").children)b.disabled=balance===null;
 redraw();
}
async function refreshMarket(){
 const key=++queue;
 const [p,b]=await Promise.allSettled([desk.market(from,to),desk.balance(from)]);
 if(key!==queue)return;
 market=p.status==="fulfilled"?p.value:null;balance=b.status==="fulfilled"?b.value:null;
 if(!market)log(p.reason?.message||"无直连交易池");
 if(b.status==="rejected")log("余额查询失败，请检查网络");
 renderPrice();update();
}
async function refresh(){
 await refreshMarket();await desk.sync();renderOrders();
}
async function changePair(a,b){
 if(loading)return;
 selection++;from=a;to=b;market=null;balance=null;series=[];
 $("price").value="";$("amount").value="";
 renderPair();renderPrice();update();
 await refreshMarket();
 if(market && demo){
  $("price").value=String(Number((market.spot*1.01296).toPrecision(5)));
  $("amount").value=from===TOKENS.USDT?"25":"1000";update();
 }
}
function picker(selling){
 const tokens=desk.tokens;
 modal(selling?"选择卖出代币":"选择买入代币",
  tokens.map((t,i)=>'<button class="tokenLine" data-index="'+i+'">'+coin(t)+'<span>'+escape(t.symbol)+'<small>'+escape(short(t.address))+'</small></span></button>').join("")+
  (demo?'<p>预览提供四种模拟代币。实盘构建支持输入 QKI 代币合约地址。</p>':'<p>自定义代币需核对完整地址和代币税。</p><input id="custom" class="field" placeholder="0x…" aria-label="代币合约地址">'+btn("add","读取代币")));
 const choose=async t=>{
  close();
  if(t.address===(selling?to:from).address)await changePair(to,from);
  else if(t.address!==(selling?from:to).address)await changePair(selling?t:from,selling?to:t);
 };
 for(const el of $("body").querySelectorAll("[data-index]"))el.onclick=()=>safe(()=>choose(tokens[+el.dataset.index]));
 if(!demo)$("add").onclick=()=>safe(async()=>{await choose(await desk.token($("custom").value))});
}
function referral(){
 modal("设置邀请人",'<p>成交后，邀请人获得卖出总额的 0.2%，已含在 1% 服务费中。留空时平台收取全部服务费。</p><input class="field" id="refField" autocomplete="off" aria-label="邀请人地址" placeholder="QKI 钱包地址 · 可选">'+btn("saveRef","确认邀请人")+btn("clearRef","不使用邀请人","secondary")+(demo?btn("sampleRef","使用示例邀请人","secondary"):""));
 $("refField").value=ref;
 const apply=v=>{ref=v;close();update()};
 $("saveRef").onclick=()=>safe(()=>{
  const input=$("refField").value.trim();if(!input)return apply("");
  let v;try{v=addressOf(input)}catch{throw Error("请核对邀请人地址")}
  if(v===desk.account || v===ZERO || v===desk.contract)throw Error("请选择有效的其他钱包");
  apply(v);
 });
 $("clearRef").onclick=()=>apply("");
 if(demo)$("sampleRef").onclick=()=>apply(demoRef);
}
function explain(){
 modal("交易与费用说明",'<b>按实际到账判断限价</b><p>卖出数量含服务费。每次成交，钱包实际收到的买入代币都要达到该笔限价。池内价格仅供参考，兑换手续费、代币税与价格影响都会改变实际到手数量。</p><b>仅在成交时扣费</b><p>卖出 1,000 个代币时，服务费为 10 个。有邀请人时平台得 8 个，邀请人得 2 个，剩余 990 个直接从钱包转给池子。没有邀请人时平台得 10 个。转账税可能减少各方实收。</p><b>自动拆单</b><p>优先尝试整单。整单不满足限价时，寻找符合限价的部分。最多 5 笔代表每笔至少卖出总量的五分之一。余量小于最小单笔时不会强行成交。</p><b>授权和撤单</b><p>资金保留在钱包。实盘由下单钱包支付授权、挂单及撤单 Gas，执行钱包支付成交 Gas。撤单仅取消剩余数量，代币授权需在钱包单独撤销。到价后仍受可用余额、网络与池子深度影响。</p>'+(demo?"":row("平台收款",TREASURY)+row("限价合约",desk.contract)));
}
async function invite(){
 if(!desk.account){await connect();if(!desk.account)return}
 const url=new URL(location.href);url.search="";url.hash="";url.searchParams.set("ref",desk.account);
 const records=desk.rewards.map(r=>row(short(r.hash),label(r.amount,r.asset))).join("");
 modal("邀请奖励",'<p>通过邀请链接挂单，邀请人可获得每笔卖出额的 0.2%。奖励与交易同步结算，按卖出代币发放。</p>'+row("成交 1,000 WQKI","奖励 2 WQKI")+
  (demo?'<p>预览中可在挂单面板切换示例邀请人，展开服务费查看分成。示例钱包不会收到真实奖励。</p>'+btn("useExample","设置示例邀请人"):('<input readonly class="field" id="link" aria-label="个人邀请链接">'+btn("copy","复制邀请链接")+'<p>奖励记录 · 按合约扣费额统计</p>'+(records||"暂无记录"))));
 if(demo)$("useExample").onclick=()=>{ref=demoRef;close();$("feeDetails").hidden=false;$("feeToggle").setAttribute("aria-expanded","true");update();document.body.classList.remove("showOrders");mobileSection(false);$("orderPanel").scrollIntoView({behavior:"smooth"})};
 else{$("link").value=url.href;$("copy").onclick=()=>safe(async()=>{await navigator.clipboard.writeText(url.href);txt("copy","已复制")})}
}
async function connect(){
 if(desk.account){
  const rows=await Promise.all(desk.tokens.map(async t=>row(t.symbol,units(await desk.balance(t),t.decimals))));
  modal(demo?"模拟钱包":"我的钱包",(demo?'<p>本次预览使用虚拟余额，重置或刷新后恢复初始数据。</p>':row("QKI 地址",desk.account))+rows.join("")+btn("inviteBtn","邀请奖励","secondary"));
  $("inviteBtn").onclick=()=>safe(invite);return;
 }
 await desk.connect();txt("accountLabel",short(desk.account));await refresh();
}
function summary(o){
 const f=fees(o,o.amountIn);
 return row("卖出总额",label(o.amountIn,o.from))+row("最低到账",label(o.minOut,o.to))+row("整单服务费",label(f.fee,o.from))+row("其中平台",label(f.platform,o.from))+row("其中返给邀请人",label(f.reward,o.from))+row("单笔最小卖出",label(o.minFill,o.from));
}
function submit(){
 if(!desk.account)return busy(connect);
 if(!terms || loading || !market)return;
 const o={...terms,from,to},duration=+$("expiry").value;
 const current=selection;
 modal("确认"+(demo?"模拟":"限价")+"挂单",summary(o)+row("有效期",$("expiry").selectedOptions[0].textContent)+
  (o.referrer!==ZERO?row("邀请人",o.referrer):"")+
  (demo?'<p>只使用模拟余额。达标后会直接模拟成交，未达标的部分将保留。</p>':row("合约",desk.contract)+row("卖出代币",from.address)+row("买入代币",to.address)+'<p>请核对代币、授权上限和钱包显示的 Gas。撤单后如需清除授权，请在钱包单独操作。</p>')+
  btn("confirmOrder",demo?"确认模拟挂单":"继续到钱包"));
 $("confirmOrder").onclick=()=>busy(async()=>{
  if(current!==selection)throw Error("交易对已更改，请重新检查");
  close();
  const {from:a,to:b,...data}=o;
  const placed=await desk.place(data,a,b,duration,log);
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
 modal("订单详情",summary(o)+row("累计卖出",label(sold,o.from))+row("实际到账",label(o.received,o.to))+row(o.cancelled?"已撤销数量":"未成交数量",label(o.remaining,o.from))+row("到期时间",new Date(o.deadline*1000).toLocaleString("zh-CN"))+
  (o.referrer!==ZERO?row("邀请人",o.referrer):"")+o.fills.map((f,i)=>'<hr style="border:0;border-top:1px solid #314150"><b>第 '+(i+1)+' 笔</b>'+row("卖出",label(f.part,o.from))+row("实收",label(f.out,o.to))+row("服务费",label(f.fee,o.from))+row("邀请奖励",label(f.reward,o.from))+(f.hash?'<a target="_blank" rel="noopener" class="positive" href="'+EXPLORER+'/tx/'+escape(f.hash)+'">查看交易</a>':"")).join("")+
  (demo&&unexpired(o,now())?btn("chooseThis","对本单模拟行情"):""));
 if($("chooseThis"))$("chooseThis").onclick=()=>{desk.orders=[o,...desk.orders.filter(x=>x!==o)];close();tab="open";renderOrders();log("已选中 "+o.id)};
}
function cancel(o){
 modal("确认撤单",row("取消剩余数量",label(o.remaining,o.from))+row("已到账",label(o.received,o.to))+
 '<p>已成交部分保持不变。'+(demo?"撤单不会产生费用。":"撤单需要 Gas，原有授权将保留。")+'</p>'+btn("confirmCancel","确认撤单"));
 $("confirmCancel").onclick=()=>busy(async()=>{close();await desk.cancel(o);log("已撤销剩余挂单");txt("result","剩余委托已撤销。");await refresh()});
}
function opens(){return desk.orders.filter(o=>unexpired(o,now()))}
function renderOrders(){
 const open=opens();txt("count",open.length);txt("mobCount",open.length);$("mobCount").hidden=open.length===0;
 for(const b of document.querySelectorAll("[data-tab]"))b.classList.toggle("chosen",b.dataset.tab===tab);
 const isFill=tab==="fills";
 const rows=isFill?desk.orders.flatMap(o=>o.fills.map(f=>({o,f})).reverse()):(tab==="open"?open:desk.orders.filter(o=>!open.includes(o))).map(o=>({o}));
 const headings=isFill?["交易对","卖出数量","实际到账","服务费",""]:["交易对 / 数量","净限价","成交进度","状态",""];
 let html='<div class="listRow listHead">'+headings.map(s=>'<span>'+s+'</span>').join("")+'</div>';
 rows.forEach(({o,f},i)=>{
  const ratio=percent(o.amountIn-o.remaining,o.amountIn),active=unexpired(o,now());
  const status=o.cancelled?"已撤单":!o.remaining?"已成交":!active?"已过期":ratio>0?"部分成交":"待成交";
  html+='<div class="listRow"><button data-info="'+i+'"><strong>'+escape(o.from.symbol+' / '+o.to.symbol)+'</strong><small>'+escape(f?o.from.symbol:shortVal(o.amountIn,o.from)+" "+o.from.symbol)+'</small></button>';
  if(f)html+='<span data-label="卖出数量">'+shortVal(f.part,o.from)+'</span><span>'+escape(shortVal(f.out,o.to)+" "+o.to.symbol)+'</span><span>费 '+shortVal(f.fee,o.from)+'</span>';
  else html+='<span data-label="净限价">'+num(priceOf(o,o.from,o.to))+'</span><div>'+ratio+'%<div class="progress"><i style="width:'+ratio+'%"></i></div></div><span class="'+(o.cancelled?"":active&&!ratio?"caution":"positive")+'">'+status+'</span>';
  html+=!f&&active?'<button data-cancel="'+i+'">撤单</button></div>':'<button data-info="'+i+'">详情</button></div>';
 });
 $("list").innerHTML=rows.length?html:'<div class="empty">'+(!desk.account?"连接钱包后查看委托":isFill?"暂无成交明细":tab==="open"?"当前没有待成交挂单":"暂无历史订单")+'</div>';
 for(const e of $("list").querySelectorAll("[data-info]"))e.onclick=()=>detail(rows[+e.dataset.info].o);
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
$("period").onclick=e=>{if(e.target.dataset.span){span=+e.target.dataset.span;for(const b of $("period").children)b.classList.toggle("selected",+b.dataset.span===span);renderPrice()}};
$("account").onclick=()=>busy(connect);$("helpButton").onclick=$("termsHelp").onclick=explain;
$("inviteNav").onclick=$("mobileInvite").onclick=()=>safe(invite);
$("tradeNav").onclick=()=>$("orderPanel").scrollIntoView({block:"nearest",behavior:"smooth"});
$("refButton").onclick=referral;
$("feeToggle").onclick=()=>{const details=$("feeDetails");details.hidden=!details.hidden;$("feeToggle").setAttribute("aria-expanded",String(!details.hidden))};
$("reset").onclick=()=>{modal("重置模拟环境","<p>恢复初始挂单和虚拟余额，清除本次预览的模拟交易记录。</p>"+btn("doReset","重置模拟数据"));$("doReset").onclick=()=>{close();location.reload()}};
$("sellToken").onclick=$("tokenTitle").onclick=()=>picker(true);$("buyToken").onclick=()=>picker(false);
$("swap").onclick=()=>safe(()=>changePair(to,from));
$("submit").onclick=submit;
$("atMarket").onclick=()=>safe(async()=>{
 if(!market)return;
 const currentSelection=selection,amountValue=$("amount").value;
 const n=amountOf(amountValue.trim(),from.decimals);
 const out=demo?quote(n-n/100n,market.rin,market.rout):await desk.estimate(n,from,to,market);
 if(currentSelection!==selection || amountValue!==$("amount").value)return;
 const v=out*10n**BigInt(from.decimals+18)/(n*10n**BigInt(to.decimals));
 if(!v)throw Error("数量过小，无法计算净价");
 $("price").value=units(v,18);update();
});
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
 $("notice").hidden=$("lab").hidden=$("period").hidden=true;
 $("liveSpan").hidden=false;$("liveSpan").textContent="本次会话";
 document.querySelector(".workspace").style.marginTop="22px";
 txt("networkStatus","QKI 主网 · "+short(desk.contract));txt("accountLabel","连接钱包");
 txt("security","资金留在钱包 · 成交时按限价校验实收");
 $("atMarket").title="净价含 1% 服务费和池内费用。仅对 CCT 单独预估转账费";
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
renderPair();renderOrders();update();safe(refresh);
