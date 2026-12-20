import {CHAIN_ID,RPC} from "./domain.js";

// The full operator-supplied list is opt-in. Only the chosen entry receives
// requests; failed TLS/CORS/chain checks never trigger a different provider.
export const rpcNodes=Object.freeze([
 {id:"rpc2",label:"qkiscan.io · 节点 2",url:RPC},
 {id:"rpc3",label:"qkiscan.io · 节点 3",url:"https://rpc3.qkiscan.io"},
 {id:"rpc1",label:"qkiscan.io · 节点 1",url:"https://rpc1.qkiscan.io"},
 ...[1,2,3].map(i=>({id:"qkirpc"+i,label:"qkirpc.org · 节点 "+i,url:"https://rpc"+i+".qkirpc.org"})),
 ...["116.62.144.117","118.178.121.168","101.132.39.198","8.210.130.36","139.224.206.117"].map(host=>({id:"ip-"+host,label:"IP 直连 · "+host,url:"https://"+host}))
].map(Object.freeze));
export const defaultRpcNode="qkirpc1";
const resolve=id=>rpcNodes.find(n=>n.id===id);
const allow=new Set(["eth_blockNumber","eth_getBlockByNumber","eth_chainId","eth_getCode","eth_call","eth_getLogs","eth_syncing"]);
let seq=0;
const isQuantity=x=>typeof x==="string"&&/^0x(?:0|[1-9a-f][0-9a-f]*)$/i.test(x);
const isHash=x=>typeof x==="string"&&/^0x[0-9a-f]{64}$/i.test(x);
export const nodePreference=(scope,id)=>{
 const key="qkswap.v2.read-rpc."+scope;
 if(id===undefined){try{return resolve(localStorage.getItem(key))?.id??defaultRpcNode}catch{return defaultRpcNode}}
 if(!resolve(id))throw Error("未知的读取节点");
 try{localStorage.setItem(key,id)}catch{}
};

// Bind requests and caches to one allowlisted public endpoint. No account,
// signing or wallet RPC methods are accepted here, and no automatic fallback
// obscures which node supplied the selected view's data.
export function makePublicRpc(id=defaultRpcNode,fetcher=(...args)=>fetch(...args)){
 const node=resolve(id);
 if(!node)throw Error("未知的读取节点");
 async function send(requests,batched,ms){
  const tasks=requests.map(([method,...params])=>{
   if(!allow.has(method))throw Error("只读请求不支持该操作");
   return {method,params,id:++seq,jsonrpc:"2.0"};
  });
  const ctrl=new AbortController(),timeout=setTimeout(()=>ctrl.abort(),ms);
  try{
   const response=await fetcher(node.url,{method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify(batched?tasks:tasks[0]),signal:ctrl.signal,credentials:"omit",cache:"no-store",redirect:"error"});
   if(!response.ok)throw Error("节点响应异常");
   const raw=await response.json(),replies=batched?raw:[raw];
   if(!Array.isArray(replies)||replies.length!==tasks.length||replies.some(r=>r?.jsonrpc!=="2.0"))throw Error("节点没有返回完整数据");
   const indexed=new Map(replies.map(x=>[x.id,x]));
   return tasks.map(task=>{
    const reply=indexed.get(task.id);
    if(!reply||!("result" in reply)&&!("error" in reply))throw Error("节点漏回请求");
    return reply;
   });
  }catch(err){
   if(err?.name==="AbortError")throw Error("节点响应超时");
   throw err;
  }finally{clearTimeout(timeout)}
 }
 let current=null,inflight=null,highest=0n;
 async function probe(fresh=false){
  if(inflight)return inflight;
  if(!fresh&&current&&Date.now()-current.checked<15000)return current;
  current=null;
  inflight=(async()=>{
   const started=performance.now();
   const [chain,tip]=await send([["eth_chainId"],["eth_getBlockByNumber","latest",false]],true,7500);
   const block=tip.result;
   if(!isQuantity(chain.result)||BigInt(chain.result)!==CHAIN_ID)throw Error("节点不是 QKI 主网");
   if(!isQuantity(block?.number)||!isQuantity(block.timestamp)||!isHash(block.hash))throw Error("节点区块格式异常");
   const age=Date.now()/1000-Number(BigInt(block.timestamp));
   if(age< -90||!BigInt(block.timestamp))throw Error("区块时间异常");
   const height=BigInt(block.number);
   if(height<highest)throw Error("节点高度回退");
   // A quiet QKI chain may keep the same head. Only use an older header
   // for read-only display after checking the selected RPC again.
   const waiting=age>180;
   if(waiting){
    const [sync,number,again]=await send([["eth_syncing"],["eth_blockNumber"],["eth_getBlockByNumber",block.number,false]],true,7500);
    if(sync.result!==false)throw Error(sync.result?"节点同步中":"无法核实节点状态");
    if(!isQuantity(number.result)||BigInt(number.result)!==height||again.result?.hash!==block.hash||
       again.result?.number!==block.number||again.result?.timestamp!==block.timestamp)throw Error("区块有变化，请刷新");
   }
   highest=height;
   return current={latency:Math.max(1,Math.round(performance.now()-started)),block,waiting,checked:Date.now()};
  })().finally(()=>{inflight=null});
  return inflight;
 }
 async function batch(requests){
  if(!requests.length)return [];
  if(requests.some(([m])=>!allow.has(m)))throw Error("只读请求不支持该操作");
  await probe();
  const out=[];
  for(let i=0;i<requests.length;i+=32)out.push(...await send(requests.slice(i,i+32),true,22000));
  return out;
 }
 async function read(method,params=[]){
  if(!allow.has(method))throw Error("只读请求不支持该操作");
  await probe();
  const [reply]=await send([[method,...params]],false,7500);
  if(reply.error)throw Object.assign(Error("节点请求失败"),{data:reply.error.data,code:reply.error.code});
  if(reply.result==null)throw Error("节点未返回数据");
  return reply.result;
 }
 return {id,probe,read,batch,get tip(){return current?.block}};
}
