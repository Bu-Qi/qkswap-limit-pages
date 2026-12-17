const QKI=20181205n, MAX_AGE=120, TIMEOUT=5500, INTERVAL=20000;
const q=(root,id)=>root.querySelector('#'+id);
const quantity=x=>typeof x==='string'&&/^0x[0-9a-f]+$/i.test(x);
export function classifyRpc(chainId,block,now=Date.now()){
 if(!quantity(chainId))return {kind:'error',label:'读取失败',detail:'钱包返回的网络编号无效。'};
 if(BigInt(chainId)!==QKI)return {kind:'warn',label:'非 QKI 网络',detail:'当前链 ID：'+BigInt(chainId)+'。请在钱包切换到 QKI 主网。'};
 if(!quantity(block?.number)||!quantity(block?.timestamp)||!/^0x[0-9a-f]{64}$/i.test(block?.hash??''))return {kind:'error',label:'读取失败',detail:'钱包节点未返回完整区块。'};
 const timestamp=Number(BigInt(block.timestamp)),age=Math.floor(now/1000)-timestamp;
 if(!Number.isSafeInteger(timestamp)||timestamp<=0||age< -30)return {kind:'warn',label:'时间异常',detail:'区块时间与设备时间不符。'};
 const height=BigInt(block.number).toLocaleString('en-US');
 return {kind:age>MAX_AGE?'warn':'ok',label:age>MAX_AGE?'区块偏旧':'响应正常',detail:'区块 '+height+' · 距今 '+Math.max(0,age)+' 秒'};
}
export function mountRpcStatus(root,provider,{now=Date.now,clock=()=>performance.now(),timeout=TIMEOUT,interval=INTERVAL}={}){
 const panel=q(root,'rpcPanel'),badge=q(root,'rpcBadge'),detail=q(root,'rpcData'),button=q(root,'rpcCheck');
 const render=({kind,label,detail:copy},elapsed=null)=>{
  panel.dataset.state=kind;badge.textContent=label;
  detail.textContent=elapsed===null?copy:copy+' · 钱包读取 '+Math.max(1,Math.round(elapsed))+' ms';
 };
 if(!provider||typeof provider.request!=='function'){
  render({kind:'idle',label:'未检测到钱包',detail:'请在钱包浏览器打开此页。'});button.disabled=true;return {check:async()=>{},stop:()=>{}};
 }
 let version=0,inFlight=false,requested=false,stopped=false,next=0;
 async function check(){
  if(stopped||root.hidden)return;
  if(inFlight){requested=true;return;}
  inFlight=true;button.disabled=true;
  const checkedVersion=version,start=clock();
  let timer;
  if(panel.dataset.state==='idle')render({kind:'idle',label:'检测中',detail:'正在读取当前钱包节点。'});
  try{
   const [chainId,block]=await Promise.race([
    Promise.all([provider.request({method:'eth_chainId'}),provider.request({method:'eth_getBlockByNumber',params:['latest',false]})]),
    new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('rpc_timeout')),timeout);})
   ]);
   if(!stopped&&checkedVersion===version){
    const v=classifyRpc(chainId,block,now());
    render(v,v.kind==='ok'||v.label==='区块偏旧'?clock()-start:null);
   }
  }catch(e){
   if(!stopped&&checkedVersion===version)render({kind:'error',label:e?.message==='rpc_timeout'?'请求超时':'读取失败',detail:'请检查钱包网络或切换可用节点后重试。'});
  }finally{
   clearTimeout(timer);inFlight=false;button.disabled=false;
   if(requested&&!stopped){requested=false;void check();}
  }
 }
 const changed=()=>{version++;render({kind:'idle',label:'网络已切换',detail:'等待检测新的钱包网络。'});void check();};
 const visible=()=>{if(!root.hidden)void check();};
 provider.on?.('chainChanged',changed);
 provider.on?.('connect',visible);
 root.addEventListener('visibilitychange',visible);
 button.addEventListener('click',visible);
 if(interval>0)next=setInterval(()=>{if(!inFlight)visible();},interval);
 void check();
 return {check,stop:()=>{stopped=true;clearInterval(next);button.removeEventListener('click',visible);root.removeEventListener('visibilitychange',visible);provider.removeListener?.('chainChanged',changed);provider.removeListener?.('connect',visible);}};
}
if(typeof document!=='undefined')mountRpcStatus(document,window.ethereum);
