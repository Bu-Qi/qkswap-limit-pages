import {RPC} from "./domain.js";

const allow=new Set(["eth_getBlockByNumber","eth_chainId","eth_getCode","eth_call","eth_getLogs"]);
let seq=0;
export async function rpcBatch(requests){
 const out=[];
 for(let i=0;i<requests.length;i+=32){
  const chunk=requests.slice(i,i+32).map(([method,...params])=>{
   if(!allow.has(method))throw Error("只读请求不支持该操作");
   return {method,params,id:++seq,jsonrpc:"2.0"};
  });
  const ctrl=new AbortController(),timeout=setTimeout(()=>ctrl.abort(),22000);
  try{
   const response=await fetch(RPC,{method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify(chunk),signal:ctrl.signal,credentials:"omit",cache:"no-store",redirect:"error"});
   if(!response.ok)throw Error("节点响应异常");
   const replies=await response.json();
   if(!Array.isArray(replies))throw Error("节点没有返回完整数据");
   const indexed=new Map(replies.map(x=>[x.id,x]));
   for(const task of chunk){
    const reply=indexed.get(task.id);
    if(!reply)throw Error("节点漏回请求");
    out.push(reply);
   }
  }finally{clearTimeout(timeout)}
 }
 return out;
}
