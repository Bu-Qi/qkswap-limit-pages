import {chartPrice,pricePair} from "./domain.js";
import {candles,chinaTime,priceText,volumeText,periods} from "./candles.js";
import {plot,sparkline} from "./plot.js";

const $=id=>document.getElementById(id);
const text=(id,s)=>{$(id).textContent=s};
const clamp=(v,a,b)=>Math.max(a,Math.min(v,b));
const pref=(key,val)=>{
 try{
  const name="qkswap.v2.chart."+key;
  if(val==null)return localStorage.getItem(name);
  localStorage.setItem(name,String(val));
 }catch{} // Storage may be disabled in an embedded DApp.
};
export function createChart(desk,demo,refresh){
 const el=$("chart"),panel=$("marketPanel"),readout=$("ohlc").querySelectorAll("b");
 const saved=Number(pref("step"));
 let step=periods.includes(saved)?saved:900,trend=pref("view")==="line";
 let tape=null,bars=[],visible=[],view=null,selected=null,drag=null,size=0,offset=0;
 let market,from,to,key="",seq=0,pending=false,queued=false,problem=false;
 let target=0,buy=false,wide=false,raf=0;
 const request=()=>{if(!raf)raf=requestAnimationFrame(()=>{raf=0;draw()})};
 const windowSize=()=>size||(el.clientWidth>480?64:40);
 function inspect(){
  const i=selected==null?-1:visible.findIndex(b=>b.time===selected);
  const b=visible[i]??visible.at(-1);
  if(view&&$("inspection")){
   const y=view.cursorY(i);
   for(const label of el.querySelectorAll("[data-y]")){
    label.style.visibility=Math.abs(Number(label.dataset.y)-y)<21?"hidden":"";
   }
   $("inspection").innerHTML=view.inspect(i);
  }
  if(!b){
   text("barTime","北京时间");text("turnover","—");
   readout.forEach(t=>t.textContent="—");return;
  }
  const live=b.time===bars.at(-1)?.time&&!problem&&(demo||tape.head===Number(market?.block));
  text("barTime",chinaTime(b.time)+(live?" · 当前":""));
  const unit=pricePair(from,to).quote.symbol;
  text("turnover",b.swaps?b.swaps+" 笔 · "+volumeText(b.volume)+" "+unit:"本段无成交");
  $("turnover").title=b.volume.toLocaleString("zh-CN",{maximumSignificantDigits:10})+" "+unit;
  $("ohlc").className="barNumbers "+(b.open===b.close?"flat":b.close>b.open?"rise":"fall");
  [b.open,b.high,b.low,b.close].forEach((v,j)=>{
   readout[j].textContent=priceText(v,el.clientWidth<306?5:el.clientWidth<520?6:8);
   readout[j].title=priceText(v,12);
  });
 }
 function markers(){
  const show=target>0&&offset===0&&!problem;
  $("triggerLegend").hidden=!show;
  const arrow=view&&!view.mark?(view.above?" ↑":" ↓"):"";
  text("triggerLegend",show?"预计触发 "+(buy?"≤ ":"≥ ")+priceText(target,6)+arrow:"");
 }
 function draw(){
  const w=el.clientWidth,h=el.clientHeight,count=windowSize();
  const limit=Math.max(0,bars.length-count);
  offset=clamp(offset,0,limit);
  visible=bars.slice(Math.max(0,bars.length-offset-count),bars.length-offset);
  const last=visible.at(-1),first=visible[0];
  const ready=!!last&&!!market&&!problem;
  const unit=from&&to?pricePair(from,to).quote.symbol:"";
  text("rangeHigh",ready?priceText(Math.max(...visible.map(b=>b.high)),7):"—");
  text("rangeLow",ready?priceText(Math.min(...visible.map(b=>b.low)),7):"—");
  text("rangeVolume",ready?volumeText(visible.reduce((n,b)=>n+b.volume,0)):"—");
  text("rangeSwaps",ready?visible.reduce((n,b)=>n+b.swaps,0).toLocaleString("en-US"):"—");
  text("rangeUnit",unit);
  $("change").hidden=!ready||!!offset;
  if(ready){
   const delta=(last.close/first.open-1)*100;
   text("change","区间 "+(delta>=0?"+":"")+delta.toFixed(2)+"%");
   $("change").classList.toggle("down",delta<0);
   $("change").title="图内涨跌幅 · "+chinaTime(first.time)+" 至 "+chinaTime(tape.end);
  }
  $("spark").innerHTML=sparkline(visible);
  $("zoomIn").disabled=!last||count<=16||visible.length<=16;
  $("zoomOut").disabled=!last||count>=Math.min(bars.length,96);
  $("latest").classList.toggle("away",!!offset);
  text("latest",offset?"最新":"复位");
  $("retryHistory").hidden=!problem;
  $("historyState").classList.toggle("warn",problem);
  const state=demo?"模拟行情":problem?(last?"保留上次行情":"历史读取失败"):pending?(last?"同步历史…":"读取历史…"):tape?"区块 "+tape.head:"等待报价";
  text("historyState","北京时间 · "+state);
  if(!w||!h){view=null;markers();return}
  if(last){
   view=plot(visible,w,h,step,trend,problem?0:target,!offset&&!problem);
   el.innerHTML=view.html;
  }else{
   view=null;
   const message=problem?"暂时无法读取历史行情":pending||!tape?"正在加载交易池数据…":"暂无完整周期数据";
   el.innerHTML='<div class="empty">'+message+'</div>';
  }
  inspect();markers();
 }
 // Updating the book never waits for historical RPCs. Only a result for the
 // currently displayed market and interval may replace the visible chart.
 async function load(){
  if(!market)return;
  if(pending){queued=true;return}
  pending=true;problem=false;queued=false;request();
  const current=seq,active=()=>seq===current;
  try{
   await desk.history(market,from,to,step,t=>{
    if(!active())return;
    const anchor=offset?visible.at(-1)?.time:null;
    tape=t;bars=candles(tape,step);
    if(anchor!=null)offset=Math.max(0,Math.round((bars.at(-1)?.time-anchor)/step)||0);
    request();
   },active);
  }catch{if(active())problem=true}
  finally{
   if(active()){
    pending=false;request();
    if(queued)load();
   }
  }
 }
 function reset(){selected=drag=null;offset=size=0;request()}
 function invalidate(){seq++;pending=queued=problem=false}
 function controls(){
  for(const b of $("period").children){
   const on=Number(b.dataset.step)===step;
   b.classList.toggle("selected",on);b.setAttribute("aria-pressed",String(on));
  }
  $("candlestick").setAttribute("aria-pressed",String(!trend));
  $("trend").setAttribute("aria-pressed",String(trend));
  el.setAttribute("aria-label",(step/60)+" 分钟"+(trend?"走势":" K 线")+"及成交额，可用左右方向键查看");
 }
 $("period").onclick=e=>{
  const next=Number(e.target.dataset.step);
  if(!periods.includes(next)||next===step)return;
  invalidate();step=next;pref("step",step);controls();reset();
  bars=tape?candles(tape,step):[];load();
 };
 function display(line){trend=line;pref("view",line?"line":"bars");controls();request()}
 $("trend").onclick=()=>display(true);
 $("candlestick").onclick=()=>display(false);
 $("retryHistory").onclick=()=>market?load():refresh();
 $("dataHelp").onclick=()=>{
  const notes=$("chartNotes");notes.hidden=!notes.hidden;
  $("dataHelp").setAttribute("aria-expanded",String(!notes.hidden));
 };
 function expand(on){
  panel.classList.toggle("expanded",on);
  $("expandChart").querySelector("span").textContent=on?"收起":"K 线";
  $("expandChart").setAttribute("aria-expanded",String(on));
  $("expandChart").setAttribute("aria-label",on?"收起 K 线":"展开 K 线");
  request();
 }
 $("expandChart").onclick=()=>{
  const on=!panel.classList.contains("expanded");
  expand(on);pref("open",on?"1":"0");
 };
 function enlarge(on){
  wide=on;panel.classList.toggle("large",on);
  document.body.classList.toggle("chartOpen",on);
  $("largeChart").setAttribute("aria-pressed",String(on));
  $("largeChart").title=on?"退出大图":"放大图表";
  $("largeChart").setAttribute("aria-label",$("largeChart").title);
  $("largeChart").querySelector("path").setAttribute("d",on?"M6 6l12 12M6 18 18 6":"M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5");
  for(const area of document.querySelectorAll("header,footer,.orderPanel,.mobNav,.orders,.notice"))area.inert=on;
  if(on)expand(true);
  $("largeChart").focus({preventScroll:true});request();
 }
 $("largeChart").onclick=()=>enlarge(!wide);
 document.addEventListener("keydown",e=>{
  if(e.key==="Escape"&&!$("modal").open){if(wide)enlarge(false);selected=null;inspect()}
 });
 function zoom(direction){
  const n=windowSize();
  size=clamp(Math.round(n*(direction>0?.75:1.34)),16,Math.max(16,Math.min(96,bars.length)));
  selected=null;request();
 }
 $("zoomIn").onclick=()=>zoom(1);
 $("zoomOut").onclick=()=>zoom(-1);
 $("latest").onclick=reset;
 const aim=e=>{
  if(!view)return;
  const i=view.at(e.clientX-el.getBoundingClientRect().left);
  selected=visible[i]?.time??null;inspect();
 };
 el.onpointerdown=e=>{
  if(!view||!e.isPrimary)return;
  drag={x:e.clientX,offset};el.setPointerCapture(e.pointerId);aim(e);
 };
 el.onpointermove=e=>{
  if(!view||!e.isPrimary)return;
  if(drag&&Math.abs(e.clientX-drag.x)>6&&bars.length>windowSize()){
   offset=clamp(drag.offset+Math.round((e.clientX-drag.x)/view.dx),0,bars.length-windowSize());
   selected=null;request();
  }else if(drag||e.pointerType==="mouse")aim(e);
 };
 el.onpointerup=el.onpointercancel=()=>{drag=null};
 el.onpointerleave=e=>{if(!drag&&e.pointerType==="mouse"){selected=null;inspect()}};
 el.onkeydown=e=>{
  if(!["ArrowLeft","ArrowRight"].includes(e.key)||!visible.length)return;
  e.preventDefault();
  const pos=bars.findIndex(b=>b.time===(selected??visible.at(-1).time));
  const i=clamp(pos+(e.key==="ArrowLeft"?-1:1),0,bars.length-1);
  selected=bars[i].time;
  if(i<bars.length-offset-visible.length)offset=bars.length-i-visible.length;
  if(i>=bars.length-offset)offset=bars.length-i-1;
  request();
 };
 controls();expand((pref("open")??(matchMedia("(max-width:900px)").matches?"0":"1"))!=="0");
 new ResizeObserver(request).observe(el);
 return {
  update(m,a,b,failed,sourceId){
   const id=a.address+"/"+b.address+"/"+(sourceId??"");
   if(key!==id){
    invalidate();key=id;bars=visible=[];view=tape=null;target=0;reset();
   }
   from=a;to=b;market=m;
   if(!m){
    invalidate();problem=failed||!!tape;text("spot","—");request();return;
   }
   text("spot",Number(chartPrice(m,a,b).toPrecision(7)).toString());
   load();
  },
  setTrigger(n,isBuy){
   if(n===target&&buy===isBuy)return;
   target=n;buy=isBuy;request();
  }
 };
}
