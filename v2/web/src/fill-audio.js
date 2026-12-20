// Baseline each successfully read book separately. A temporarily failed read or
// a switch to a lagging RPC must never replay a wallet's old notifications.
export function fillTracker(){
 let account=null;
 const snapshots=new Map();
 return desk=>{
  if(account!==desk.account){account=desk.account;snapshots.clear()}
  if(!account)return 0;
  let count=0;
  for(const book of desk.books??[desk]){
   if(desk.failedBooks?.includes(book))continue;
   const id=book.contract??"demo",first=!snapshots.has(id);
   if(first)snapshots.set(id,new Set());
   const seen=snapshots.get(id);
   for(const order of book.orders){
    if(order.maker!==account)continue;
    order.fills.forEach((fill,index)=>{
     const key=order.id+"/"+(fill.hash??"demo-"+index);
     if(!first&&!seen.has(key))count++;
     seen.add(key);
    });
   }
  }
  return count;
 };
}

// A short, soft two-note chime. No remote audio or microphone access.
export function chimeSamples(rate){
 const out=new Float32Array(Math.ceil(.64*rate));
 for(const [start,hz,gain]of [[0,659.255,.108],[.105,987.767,.094]]){
  const offset=Math.round(start*rate);
  for(let i=offset;i<out.length;i++){
   const t=(i-offset)/rate,phase=2*Math.PI*hz*t;
   const env=Math.min(1,t/.008,(out.length-1-i)/(.04*rate))*Math.exp(-8*t);
   out[i]+=gain*env*(Math.sin(phase)+.21*Math.sin(2.003*phase)+.07*Math.sin(3.01*phase));
  }
 }
 return out;
}

export function setupChime(button,notify){
 const key="qkswap.v2.tradeSound",Audio=window.AudioContext||window.webkitAudioContext;
 let enabled=true,context,buffer;
 try{enabled=localStorage.getItem(key)!=="off"}catch{}
 const render=()=>{
  button.setAttribute("aria-pressed",String(enabled));
  button.querySelector("use").setAttribute("href",enabled?"#soundOn":"#soundOff");
  button.title=enabled?"成交提示音已开，点击静音":"点击开启并试听成交提示音";
 };
 if(!Audio){button.disabled=true;button.title="当前浏览器不支持提示音";enabled=false;button.setAttribute("aria-pressed","false");button.querySelector("use").setAttribute("href","#soundOff");return ()=>{}}
 render();
 function unlock(){
  if(!enabled||context?.state==="running")return;
  try{
   context??=new Audio();
   if(context.state!=="running")context.resume().catch(()=>{});
  }catch{} // A restricted wallet webview can still place and review orders.
 }
 function play(){
  if(!enabled||document.hidden||!context)return;
  try{
   if(!buffer){
    const samples=chimeSamples(context.sampleRate);
    buffer=context.createBuffer(1,samples.length,context.sampleRate);
    buffer.getChannelData(0).set(samples);
   }
   const src=context.createBufferSource();src.buffer=buffer;
   src.connect(context.destination);src.start();
  }catch{}
 }
 for(const type of ["pointerup","touchend","keydown","click"])
  document.addEventListener(type,unlock,{capture:true,passive:true});
 button.onclick=()=>{
  enabled=!enabled;
  try{localStorage.setItem(key,enabled?"on":"off")}catch{}
  render();
  if(enabled){unlock();play()}
  notify(enabled?"已开启成交提示音":"已关闭成交提示音");
 };
 return ()=>{if(context?.state==="running")play()};
}

