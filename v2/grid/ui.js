import {parse,format,centered,spot,start,advance,move,paperPool,nextPrice,pack,unpack} from "./engine.js";
import {reader} from "./market.js";
import {TOKENS} from "../web/src/domain.js";
import {$,set,escape,fmt,line,clock,display,plot,renderOrders,pairName,csv} from "./view.js";

const market=reader(),key="qkswap-grid.paper.v1",now=()=>Math.floor(Date.now()/1000);
const demo=paperPool(TOKENS.WQKI,TOKENS.USDT,parse("2.4"),parse("48000",6));
const defaults={low:"1.92",high:"2.88",budget:"1000",count:"8",kind:"linear",inventory:"dual",
 service:"1",buyTax:"0",sellTax:"0",quoteTax:"0",gas:"0"};
const fields=Object.keys(defaults);
const params=()=>Object.fromEntries(fields.map(k=>[k,$(k).value.trim()]));
const write=v=>fields.forEach(k=>$(k).value=v[k]);
const message=(el,txt,style="")=>{set(el,txt);$(el).className=style};
const notice=(msg,style)=>message("notice",msg,style);
const failure=e=>e?.name==="AbortError"||e instanceof TypeError?"节点读取超时或网络异常，请稍后重试":e.message;
const on=(key,fn)=>$(key).addEventListener("click",fn);
const buttons=(kind,fn)=>document.querySelectorAll("[data-"+kind+"]").forEach(b=>b.onclick=()=>fn(b.dataset[kind]));
const toggle=(kind,v)=>document.querySelectorAll("[data-"+kind+"]").forEach(b=>{
 const active=b.dataset[kind]===String(v);
 b.classList.toggle("on",active);b.setAttribute("aria-pressed",String(active));
});
const pairSpec=p=>({base:p.base.address,quote:p.quote.address});
const manualOrigin=p=>{
 const {block,time,hash,...sandbox}=p;
 return {...sandbox,sampleBlock:block??p.sampleBlock};
};
const modes={
 manual:"用示例深度或链上快照，手动改价或播放预设波动。",
 follow:"每 15 秒只读池子一次，模拟成交。页面切后台会暂停。",
 history:"按历史区块末的池子储备回放，每个有变化的区块撮合一次。"
};
const fresh=()=>({s:start(demo,defaults),mode:"manual",config:defaults});
let current=fresh(),running=false,timer,epoch=0,showTrades=false,restored=false;
let draftMode="manual",candidate=demo,record=null,span=1200,request=0,waiting=false,by="pair",custom=false;
let lastSpec=pairSpec(demo),denomination=demo.quote.address,asset=demo.base.address;
function save(){
 try{localStorage.setItem(key,pack(current));set("saved","记录已保存在本机")}
 catch{set("saved","无法保存，请导出成交记录");$("saved").style.display="block"}
}
function tab(trades){
 showTrades=trades;
 $("openTab").classList.toggle("selected",!trades);$("tradeTab").classList.toggle("selected",trades);
 $("orders").scrollTop=0;renderOrders(current.s,trades);
}
function controls(){
 const {mode,s}=current,manual=mode==="manual",review=mode==="history";
 $("manual").hidden=!manual;
 $("up").hidden=$("down").hidden=!manual;
 $("restart").hidden=review;
 $("run").classList.toggle("pause",running);
 set("run",review?"调整参数再回测":running?"暂停":manual?"开始推演":s.ticks?"继续跟随":"开始跟随");
 const state=review?"已回测":running?manual?"推演中":"跟随中":s.ticks?"已暂停":"就绪";
 message("state",state,running?"busy":review?"held":"");
}
function render(){
 controls();display(current.s,current.mode);renderOrders(current.s,showTrades);
}
function pause(){
 epoch++;running=false;clearTimeout(timer);controls();
}
function report(txs){
 const s=current.s;
 if(txs.length){
  const buy=txs.filter(t=>!t.sell).length,sell=txs.length-buy;
  const last=txs.at(-1);
  notice((buy?"买入 "+buy+" 笔  ":"")+(sell?"卖出 "+sell+" 笔  ":"")+"· 第 "+(last.i+1)+" 格补"+(last.sell?"买":"卖")+"单 "+fmt(last.again)+" "+s.pool.quote.symbol,"buy");
 }else{
  const px=spot(s.pool);
  const touched=s.cells.some(c=>c.armed&&(c.qty?px>=c.hi:px<=c.lo));
  if(touched)notice("池价已碰线，扣除费税和价格影响后尚未达到净限价。","warm");
  else if(px>s.bounds.at(-1)||px<s.bounds[0])notice("池价已在区间外，保持现有仓位，等待价格回到网格。","warm");
  else notice("本次未成交，等待净价达到下一条网格线。");
 }
}
function sample(pool,time){
 const tx=advance(current.s,pool,time);
 render();report(tx);save();
}
function manualTick(price){
 if(current.mode!=="manual")return;
 const updated=move(current.s.origin,price);
 sample(updated,now());
}
function manualButton(fn){
 pause();
 try{manualTick(fn())}catch(e){notice(failure(e),"warn")}
}
function wave(){
 const s=current.s,p=spot(s.origin),phase=(s.ticks+1)*Math.PI/14;
 const frac=Math.round(9300*(-Math.sin(phase)*.9-Math.sin(phase*3.5)*.1));
 return p+BigInt(frac)*(frac>0?s.bounds.at(-1)-p:p-s.bounds[0])/10000n;
}
async function loop(version){
 if(!running||version!==epoch)return;
 if(document.hidden){pause();notice("页面已进入后台，模拟已暂停。");return}
 const follow=current.mode==="follow",begin=Date.now();
 try{
  if(follow){
   const pool=await market.observe(current.s.pool);
   if(!running||version!==epoch)return;
   if(pool.block>current.s.lastBlock)sample(pool,pool.time);
   else notice("当前区块已经采样，等待新区块。");
  }else manualTick(wave());
 }catch(e){
  if(version===epoch){pause();notice("模拟已暂停。"+failure(e),"warn")}
  return;
 }
 if(!running||version!==epoch)return;
 timer=setTimeout(()=>loop(version),follow?Math.max(1500,15000-(Date.now()-begin)):1300);
}
function play(){
 if(running){pause();notice("已暂停，模拟仓位和挂单已保留。");return}
 if(current.mode==="history"){
  resetDraft();gotoSetup();
  if(!record)loadPair(pairSpec(current.s.origin));
  return;
 }
 running=true;controls();
 if(current.mode==="follow")notice("正在核对最新区块和池内储备…");
 loop(++epoch);
}
function gotoSetup(){
 $("setup").scrollIntoView({block:"start",behavior:"instant"});
}
function viewMarket(){
 document.querySelector(".market").scrollIntoView({block:"start",behavior:"instant"});
}
function confirmReplace(){
 return !current.s.n||confirm("新建会替换当前模拟记录。需要保留明细时，请先取消并导出。继续吗？");
}
function runReview(s,events){
 s.replayed=true;
 for(const p of events.steps)advance(s,p,p.time,true);
 // A quiet last block has no new opportunity. Only update the end marker.
 s.pool=events.last;s.lastBlock=events.last.block;s.lastTime=events.last.time;
}
function reviewNote(){
 const {s,meta}=current;
 return (meta.truncated?"旧快照缺失，从首条储备记录开始。":"")+"实际区块 "+s.origin.block+" 至 "+s.lastBlock+"，"+s.ticks+" 次采样，成交 "+s.n+" 笔。";
}
async function apply(){
 if(!candidate||waiting)return;
 const initial=candidate,mode=draftMode,events=record,config=params(),version=request;
 let problem;
 try{
  if(mode==="history"&&!events)throw Error("请先读取历史交易对");
  if(mode!=="manual"&&!initial.pair)throw Error("请先读取链上池子");
  if(!confirmReplace())return;
  pause();$("apply").disabled=true;$("params").disabled=true;
  message("error","");
  let pool=initial;
  if(mode==="follow"){
   message("loadStatus","正在核对最新池价…");
   pool=await market.observe(initial);
   if(version!==request)return;
   candidate=pool;preview();message("loadStatus","");
  }
  const s=start(mode==="manual"?manualOrigin(pool):pool,config);
  if(mode==="history")runReview(s,events);
  pause();current={s,mode,config,meta:events?{span:events.span,truncated:events.truncated}:null};
  render();tab(mode==="history"&&s.n>0);save();viewMarket();
  if(mode==="follow")play();
  else if(mode==="history")notice(reviewNote(),events.truncated?"warm":"");
  else notice("模拟网格已创建。可以指定价格或开始自动推演。");
 }catch(e){
  message("loadStatus","");problem=failure(e);
 }finally{
  $("params").disabled=false;summary();
  if(problem)message("error",problem,"warn");
 }
}
function restart(){
 if(!confirmReplace())return;
 pause();
 try{
  const {s,config,mode}=current;
  current.s=start(mode==="manual"?s.origin:s.pool,config);
  render();tab(false);save();notice("已重置模拟记录，网格等待启动。");
 }catch(e){notice(failure(e),"warn")}
}
function summary(){
 $("apply").disabled=true;
 if(!candidate||waiting){$("summary").innerHTML="";return}
 try{
  const cfg=params();
  if(!cfg.budget)throw Error("请输入以 "+candidate.quote.symbol+" 计的模拟本金");
  const s=start(candidate,cfg),n=s.cells.filter(c=>c.qty).length;
  const q=candidate.quote,amount=v=>fmt(v,q.decimals)+" "+q.symbol;
  let html=line("每格买入",amount(s.lot))+line("起始持仓",fmt(s.cells.reduce((a,c)=>a+c.qty,0n),candidate.base.decimals)+" "+candidate.base.symbol)
   +line("起始余额",amount(s.cash))+line("每笔平台费 / 池费",fmt(s.cost.service,2)+"% / 0.3%");
  if(cfg.inventory==="dual"&&n)html+='<p class="muted">按起始价分配双币，不计初始建仓成本。</p>';
  if(s.lot*100n>=candidate.y)html+='<p>每格金额达到池内计价币储备的 1% 以上，价格影响可能较大。</p>';
  if(s.cost.gas*2n*s.bounds.at(-2)>=s.lot*(s.bounds.at(-1)-s.bounds.at(-2)))html+='<p>部分网格的价差可能不足以覆盖两笔 Gas。</p>';
  $("summary").innerHTML=html;
  $("apply").disabled=false;message("error","");
 }catch(e){$("summary").innerHTML="";message("error",failure(e),"warn")}
}
function preview(){
 const p=candidate;
 $("size").disabled=!p;
 if(!p){$("preview").innerHTML="";set("budgetText","模拟本金");set("gasLabel","单笔 Gas 折合计价币");summary();return}
 const {base:b,quote:q}=p;
 set("budgetText","模拟本金（"+q.symbol+"）");set("gasLabel","单笔 Gas 折合 "+q.symbol);
 const block=p.block??p.sampleBlock;
 let html='<b>'+escape(pairName(p))+'　'+escape(fmt(spot(p),24,9))+'</b><small>'
 +escape((block?"起始快照 #"+block:"本地示例")+" · 计价币储备 "+fmt(p.y,q.decimals)+" "+q.symbol)+'</small>';
 if(p.pair)html+='<details><summary>已核对 QKSwap 工厂 · 查看地址</summary>'
 +[["池子",p.pair],[b.symbol,b.address],[q.symbol,q.address]].map(([k,v])=>'<small>'+escape(k)+'</small><code>'+escape(v)+'</code>').join("")+'</details>';
 if(record)html+='<small>'+escape((record.truncated?"缺少更早快照，从首条储备记录开始。":"")+"至 #"+record.last.block+" · "+record.steps.length+" 次采样")+'</small>';
 $("preview").innerHTML=html;summary();
}
function range(width){
 if(!candidate)return;
 const bounds=centered(spot(candidate),Number(width));
 $("low").value=bounds.low;$("high").value=bounds.high;
 toggle("range",width);summary();
}
function modeUI(){
 toggle("mode",draftMode);$("period").hidden=draftMode!=="history";toggle("span",span);
 set("modeNote",modes[draftMode]);
 set("apply",draftMode==="manual"?"创建模拟网格":draftMode==="history"?"运行历史回测":"创建并跟随行情");
}
function preset(p){
 const name=["WQKI","CCT","LUC"].find(k=>p?.base.address===TOKENS[k].address&&p.quote.address===TOKENS.USDT.address);
 toggle("symbol",name||"");
}
function addresses(show){
 custom=show;$("addressFields").hidden=!show;
 set("custom",show?"收起地址":"自定义交易对");
 toggle("type",by);$("pairFields").hidden=by!=="pair";$("tokenFields").hidden=by==="pair";
}
function invalidate(note){
 request++;candidate=null;record=null;waiting=false;
 message("loadStatus",note);message("error","");preset();preview();
}
function readSpec(){
 if(by==="pair"){
  const pair=$("pair").value.trim();
  if(!pair)throw Error("请先填写池子地址");
  return {pair,flip:$("flip").checked};
 }
 return {base:$("base").value.trim(),quote:$("quote").value.trim()};
}
async function loadPair(spec){
 const mode=draftMode;
 invalidate("正在读取并核对 QKSwap 池子…");
 const version=request;waiting=true;
 try{
  const input=spec||readSpec();
  lastSpec=input;
  const p=await market.resolve(input);
  if(version!==request)return;
  let events=null;
  if(mode==="history"){
   message("loadStatus","池子已核对，正在读取历史储备变化…");
   events=await market.history(p,span);
   if(version!==request)return;
  }
  waiting=false;candidate=events?.origin||p;record=events;
  // Never silently carry a USDT size, a quote Gas estimate or token taxes to a new denomination.
  if(denomination!==p.quote.address){
   $("budget").value="";$("gas").value="0";$("quoteTax").value="0";
  }
  if(asset!==p.base.address){$("buyTax").value="0";$("sellTax").value="0"}
  denomination=p.quote.address;asset=p.base.address;
  $("pair").value=p.pair;$("base").value=p.base.address;$("quote").value=p.quote.address;
  $("flip").checked=!p.base0&&p.quote.address!==TOKENS.USDT.address;
  lastSpec=pairSpec(p);
  preset(p);range(20);preview();message("loadStatus","");addresses(false);
 }catch(e){
  if(version!==request)return;
  waiting=false;candidate=null;record=null;preview();
  message("loadStatus",failure(e),"warn");
 }
}
function resetDraft(example=false){
 const {s,mode,config,meta}=example?fresh():current;
 request++;waiting=false;draftMode=mode;span=meta?.span||1200;lastSpec=pairSpec(s.origin);
 denomination=s.origin.quote.address;asset=s.origin.base.address;
 const keep=!example&&mode==="history"&&record&&record.origin.block===s.origin.block&&record.last.block===s.lastBlock&&record.origin.pair===s.origin.pair&&record.origin.base.address===s.origin.base.address;
 record=keep?record:null;
 candidate=mode==="history"&&!record?null:s.origin;
 $("base").value=s.origin.base.address;$("quote").value=s.origin.quote.address;
 $("pair").value=s.origin.pair||"";$("flip").checked=s.origin.base0===false&&s.origin.quote.address!==TOKENS.USDT.address;
 addresses(false);write(config);modeUI();toggle("range",example||s.origin===demo&&config===defaults?20:"");
 message("error","");message("loadStatus",candidate?"":"选择交易对后可重新读取历史区间。");
 preset(s.origin);preview();
}
function download(){
 const data=csv(current.s);
 const href=URL.createObjectURL(new Blob([data],{type:"text/csv;charset=utf-8"}));
 const a=document.createElement("a");a.href=href;a.download="QKSwap-grid-"+current.mode+"-"+now()+".csv";a.click();setTimeout(()=>URL.revokeObjectURL(href),1500);
}
on("counts",()=>{tab(current.s.n>0);document.querySelector(".book").scrollIntoView({block:"start"})});
on("size",()=>{
 const n=Number($("count").value);
 if(!candidate||!Number.isInteger(n)||n<2||n>50){message("error","请先选池子并设置 2 到 50 格","warn");return}
 const hint=candidate.y/1000n;
 if(!hint){message("error","计价币的最小单位已超过该比例，请手动输入模拟金额。","warn");return}
 $("budget").value=format(hint*BigInt(n),candidate.quote.decimals);
 summary();
});
on("run",play);on("restart",restart);on("step",()=>manualButton(()=>parse($("tick").value)));
$("tick").addEventListener("keydown",e=>{if(e.key==="Enter")$("step").click()});
on("up",()=>manualButton(()=>nextPrice(current.s,true)));on("down",()=>manualButton(()=>nextPrice(current.s,false)));
on("apply",apply);on("openTab",()=>tab(false));on("tradeTab",()=>tab(true));on("csv",download);
on("demo",()=>resetDraft(true));on("edit",gotoSetup);on("change",()=>{addresses(true);gotoSetup()});
on("custom",()=>addresses(!custom));on("read",()=>loadPair());
on("help",()=>{if(running)pause();$("guide").showModal()});on("close",()=>$("guide").close());
buttons("mode",v=>{
 if(v===draftMode&&candidate)return;
 draftMode=v;modeUI();
 if(!lastSpec&&custom)loadPair();
 else if(v==="manual"&&candidate&&!record){request++;waiting=false;preview()}
 else loadPair(lastSpec);
});
buttons("span",v=>{span=Number(v);toggle("span",span);loadPair(lastSpec)});
buttons("type",v=>{if(v!==by){by=v;lastSpec=null;addresses(true);invalidate("输入地址后，请先读取池子。")}});
buttons("symbol",v=>{addresses(false);toggle("symbol",v);loadPair({base:TOKENS[v].address,quote:TOKENS.USDT.address})});
buttons("range",v=>range(Number(v)));
for(const k of ["pair","base","quote","flip"])$(k).addEventListener("input",()=>{lastSpec=null;invalidate("地址已更改，请重新读取。")});
for(const k of fields)$(k).addEventListener("input",()=>{
 if(k==="low"||k==="high")toggle("range","");
 summary();
});
document.addEventListener("visibilitychange",()=>{if(document.hidden&&running){pause();notice("已暂停。回到前台后请手动继续。")}});
window.addEventListener("pagehide",()=>{if(running)pause()});
new ResizeObserver(()=>plot(current.s)).observe($("chart"));
try{
 const raw=localStorage.getItem(key);
 if(raw){
  const stored=unpack(raw);
  if(!Object.hasOwn(modes,stored.mode)||!stored.s||stored.s.marks.length>(stored.mode==="history"?3601:120)||stored.s.trades.length>500)throw Error();
  start(stored.s.origin,stored.config);current=stored;restored=true;
 }
 render();resetDraft();
}catch{current=fresh();restored=false;render();resetDraft()}
if(restored){
 notice(current.mode==="history"?reviewNote():"已恢复上次模拟，当前处于暂停状态。");
 set("saved","已恢复本机记录");
}else notice("点击「下探买入」再「上探卖出」，试跑一次自动补单。");
