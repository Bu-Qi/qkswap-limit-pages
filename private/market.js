import {candles,chinaTime,priceText,volumeText} from '../v2/web/src/candles.js';
import {plot} from '../v2/web/src/plot.js';
const nodes=['rpc2.qkiscan.io','rpc3.qkiscan.io','rpc1.qkiscan.io','rpc1.qkirpc.org','rpc2.qkirpc.org','rpc3.qkirpc.org','116.62.144.117','118.178.121.168','101.132.39.198','8.210.130.36','139.224.206.117'];
const SYNC='0x1c411e9a96e071241c2f21f7726b17ae89e3cab4c78be50e062b03a9fffbbad1';
const SWAP='0xd78ad95fa46c994b6551d0da85fc275fe613ce37657fb8d5e3d130840159d822';
const qty=x=>'0x'+BigInt(x).toString(16),w=x=>x.slice(2).toLowerCase().padStart(64,'0');
const addr=d=>'0x'+d.slice(-40).toLowerCase(), same=(a,b)=>a?.toLowerCase()===b?.toLowerCase();
const isHash=x=>/^0x[0-9a-f]{64}$/i.test(x??'');
const num=x=>{if(typeof x!=='string'||!/^0x[0-9a-f]+$/i.test(x))throw Error('区块数据异常');const n=Number(BigInt(x));if(!Number.isSafeInteger(n))throw Error('区块数据超限');return n;};
const words=(d,n)=>{if(!new RegExp('^0x[0-9a-f]{'+n*64+'}$','i').test(d))throw Error('池子返回格式异常');return d.slice(2).match(/.{64}/g).map(x=>BigInt('0x'+x));};
const rpcAllow=new Set(['eth_chainId','eth_getBlockByNumber','eth_call','eth_getLogs']);
let serial=0;
export function marketRpc(host,fetcher=fetch,signal){
 if(!nodes.includes(host))throw Error('未知节点');
 return async calls=>{
  const req=calls.map(([method,...params])=>{if(!rpcAllow.has(method))throw Error('仅支持行情读取');return {jsonrpc:'2.0',id:++serial,method,params};});
  if(signal?.aborted)throw Error('已切换行情');
  const ac=new AbortController(),abort=()=>ac.abort(),timer=setTimeout(abort,9500);
  signal?.addEventListener('abort',abort,{once:true});
  try{
   const r=await fetcher('https://'+host,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(req),credentials:'omit',redirect:'error',cache:'no-store',signal:ac.signal});
   if(!r.ok)throw Error('节点请求失败');
   const out=await r.json();
   if(!Array.isArray(out)||out.length!==req.length)throw Error('节点批量回包异常');
   const map=new Map(out.map(x=>[x.id,x]));
   return req.map(x=>{const v=map.get(x.id);if(v?.jsonrpc!=='2.0'||v.error||v.result==null)throw Error('节点未返回所需数据');return v.result;});
  }finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
 };
}
const block=n=>['eth_getBlockByNumber',n==='latest'?n:qty(n),false];
const read=(to,data,n)=>['eth_call',{to,data},qty(n)];
function parseHead(b,n=undefined){
 const height=num(b?.number),time=num(b?.timestamp);
 if(!isHash(b.hash)||!time||n!==undefined&&height!==n)throw Error('区块无法核对');
 return {height,time,hash:b.hash};
}
function calc(r,baseIndex,decimals){
 const a=r[baseIndex],b=r[1-baseIndex];
 return a&&b?Number(b)/Number(a)*10**(decimals-6):null;
}
export async function getMarket(rpc,d,token,now=Date.now()){
 const started=performance.now(),[chain,b]=await rpc([['eth_chainId'],block('latest')]);
 if(BigInt(chain)!==20181205n)throw Error('不是 QKI 主网');
 const h=parseHead(b),age=now/1000-h.time;
 if(age>180||age< -30)throw Error('节点区块过旧或时间异常');
 const usdt=d.tokens.find(x=>x.symbol==='USDT');
 const [raw]=await rpc([read(d.factory,'0xe6a43905'+w(token.address)+w(usdt.address),h.height)]);
 if(words(raw,1)[0]===0n)throw Error('没有直连交易池');
 const pair=addr(raw),[r,t0,t1]=await rpc([read(pair,'0x0902f1ac',h.height),read(pair,'0x0dfe1681',h.height),read(pair,'0xd21220a7',h.height)]);
 words(t0,1);words(t1,1);
 const original=addr(t0),other=addr(t1),i=same(original,token.address)?0:1;
 if(!(i===0?same(other,usdt.address):same(original,usdt.address)&&same(other,token.address)))throw Error('池子代币不匹配');
 const price=calc(words(r,3),i,token.decimals);
 if(!(price>0&&Number.isFinite(price)))throw Error('直连池无有效储备');
 return {...h,pair,i,price,decimals:token.decimals,latency:Math.round(performance.now()-started)};
}
export async function getTape(rpc,m,step,active=()=>true){
 const first=Math.max(0,m.height-Math.min(24000,Math.ceil(44*step/18)+25)),all=[];
 for(let a=first;a<=m.height;){
  const calls=[];
  for(let j=0;j<3&&a<=m.height;j++){const b=Math.min(a+1499,m.height);calls.push(['eth_getLogs',{address:m.pair,fromBlock:qty(a),toBlock:qty(b),topics:[[SYNC,SWAP]]}]);a=b+1;}
  if(!active())return null;
  for(const logs of await rpc(calls)){
   if(!Array.isArray(logs)||logs.length>=1000)throw Error('节点历史返回不完整');
   all.push(...logs);
  }
 }
 const heights=new Set([first,m.height]);
 for(const l of all)if(!l.blockTimestamp)heights.add(num(l.blockNumber));
 if(heights.size>550)throw Error('节点缺少历史区块时间');
 const times=new Map(),numbers=[...heights];
 for(let i=0;i<numbers.length;i+=28){
  if(!active())return null;
  const ns=numbers.slice(i,i+28);
  (await rpc(ns.map(block))).forEach((v,j)=>times.set(ns[j],parseHead(v,ns[j])));
 }
 if(times.get(m.height).hash!==m.hash)throw Error('区块已变化，请刷新');
 const start=times.get(first).time,events=[],seen=new Set();
 for(const l of all){
  const n=num(l.blockNumber),i=num(l.logIndex),k=n+':'+i,t=times.get(n),sig=l.topics?.[0];
  if(l.removed||!same(l.address,m.pair)||n<first||n>m.height||!isHash(l.blockHash)||t&&t.hash!==l.blockHash||(sig!==SYNC&&sig!==SWAP)||seen.has(k))throw Error('历史日志无法核对');
  seen.add(k);
  const time=l.blockTimestamp?num(l.blockTimestamp):t?.time;
  if(!time||time<start||time>m.time||t&&time!==t.time)throw Error('交易记录时间异常');
  const r=words(l.data,sig===SYNC?2:4),quote=1-m.i;
  events.push({height:n,index:i,time,...(sig===SYNC?{price:calc(r,m.i,m.decimals)}:{volume:Number(r[quote]+r[quote+2])/1e6})});
 }
 events.sort((a,b)=>a.height-b.height||a.index-b.index);
 if(events.some((e,i)=>i&&e.time<events[i-1].time))throw Error('历史顺序异常');
 const last=events.findLast(e=>e.price!==undefined)?.price;
 if(last!=null&&Math.abs(last/m.price-1)>1e-9)throw Error('历史与当前池价不一致');
 return {start,end:m.time,seed:null,events};
}
export function mountMarket(root,d){
 const $=id=>root.getElementById(id),get=t=>d.tokens.find(x=>x.symbol===t),host=$('marketSource');
 for(const n of nodes){const o=root.createElement('option');o.value=n;o.textContent=n;host.append(o);}
 try{const saved=localStorage.getItem('qki.private.chart-source');if(nodes.includes(saved))host.value=saved;}catch{}
 let step=300,line=true,request,quoteKey='',chartKey='',bars=[],drawing='';
 const plate=$('marketPlot'),shell=$('plotShell'),price=$('marketPrice'),delta=$('marketDelta');
 const fields=['Open','High','Low','Close'];
 function status(text,state=''){
  shell.dataset.state=state;
  $('marketMessage').textContent=text;
 }
 function paint(){
  if(!bars.length){
   if(drawing)plate.replaceChildren();
   drawing='';return;
  }
  const width=Math.max(260,plate.clientWidth),height=plate.clientHeight;
  if(!height)return;
  const next=plot(bars,width,height,step,line,null,true).html;
  if(next!==drawing){plate.innerHTML=next;drawing=next;}
 }
 function showBars(next){
  bars=next;
  const end=bars.at(-1);
  $('barTime').textContent='北京时间'+(end?' '+chinaTime(end.time):'');
  $('barVolume').textContent=end?volumeText(end.volume):'—';
  for(const field of fields)$('bar'+field).textContent=end?priceText(end[field.toLowerCase()]):'—';
  if(bars.length>1){
   const pct=(end.close/bars[0].open-1)*100;
   delta.textContent=(pct>=0?'+':'')+pct.toFixed(2)+'%';
   delta.dataset.down=String(pct<0);
  }else delta.textContent='';
  paint();
 }
 function setButtons(){
  for(const b of root.querySelectorAll('[data-period]'))b.setAttribute('aria-pressed',String(Number(b.dataset.period)===step));
  for(const b of root.querySelectorAll('[data-plot]'))b.setAttribute('aria-pressed',String((b.dataset.plot==='line')===line));
 }
 async function load(){
  const period=step,token=get($('asset').value),key=host.value+'/'+token.symbol,series=key+'/'+period;
  if(request?.series===series)return;
  request?.controller.abort();
  const controller=new AbortController(),active=()=>!controller.signal.aborted;
  request={controller,series};
  const rpc=marketRpc(host.value,fetch,controller.signal);
  // Only keep a snapshot while refreshing the very same source and pair.
  if(quoteKey!==key){
   quoteKey=key;
   $('marketPair').textContent=token.symbol+' / USDT';
   price.textContent='—';$('marketBlock').textContent='区块 —';$('marketRtt').textContent='检测中';
  }
  if(chartKey!==series){chartKey=series;showBars([]);}
  shell.setAttribute('aria-busy','true');
  status(bars.length?'更新中':'正在读取链上行情…',bars.length?'updating':'loading');
  let quoted=false;
  try{
   const m=await getMarket(rpc,d,token);
   if(!active())return;
   quoted=true;
   price.textContent=priceText(m.price,8);price.dataset.stale='false';
   $('marketRtt').textContent=Math.max(1,m.latency)+' ms';
   $('marketBlock').textContent='区块 '+m.height.toLocaleString('en-US');
   if(!bars.length)status('正在读取历史行情…','loading');
   const tape=await getTape(rpc,m,period,active);
   if(!active()||!tape)return;
   showBars(candles(tape,period,44));
   status(bars.length?'':'当前区间没有可绘制的储备记录。');
  }catch{
   if(!active())return;
   if(!quoted){
    price.dataset.stale='true';$('marketRtt').textContent='读取失败';
    status(price.textContent==='—'?'行情节点不可用，请切换节点重试。':'刷新失败，显示上次池价。请切换节点或重试。','error');
   }else status(bars.length?'池价已更新，图表仍为上次数据。':'池价已更新，历史数据暂不可用。','error');
  }finally{
   if(active()){shell.setAttribute('aria-busy','false');request=null;}
  }
 }
 for(const b of root.querySelectorAll('[data-period]'))b.onclick=()=>{
  if(step===Number(b.dataset.period))return;
  step=Number(b.dataset.period);setButtons();void load();
 };
 for(const b of root.querySelectorAll('[data-plot]'))b.onclick=()=>{
  if(line===(b.dataset.plot==='line'))return;
  line=b.dataset.plot==='line';setButtons();paint();
 };
 $('asset').addEventListener('change',()=>void load());
 host.onchange=()=>{try{localStorage.setItem('qki.private.chart-source',host.value);}catch{}void load();};
 $('marketReload').onclick=()=>void load();
 let frame;
 const resize=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(paint);};
 if(typeof ResizeObserver==='function')new ResizeObserver(resize).observe(plate);
 else window.addEventListener('resize',resize);
 setInterval(()=>{if(!document.hidden&&!request)void load();},120000);
 setButtons();void load();
}
if(typeof document!=='undefined'){
 const r=await fetch('./deployment.json',{cache:'no-store'});
 if(r.ok)mountMarket(document,await r.json());
}
