import {Interface,keccak256,toQuantity} from "ethers";
import {TOKENS,RPC,CHAIN_ID,addressOf,missedLimit} from "./domain.js";
import {project,assertState,fundingGroups,fundingKey,quantity} from "./stats-data.js";
import {lotSizes} from "./pricing.js";

const token=new Interface(["function balanceOf(address) view returns(uint256)","function allowance(address,address) view returns(uint256)",
 "function symbol() view returns(string)","function decimals() view returns(uint8)"]);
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
const one=r=>{
 if(r?.error||r?.result==null)throw Error("未能获取完整的区块数据");
 return r.result;
};
const getBlock=tag=>["eth_getBlockByNumber",tag,false];
const call=(api,to,name,args,tag)=>["eth_call",{to,data:api.encodeFunctionData(name,args)},tag];
const uint=r=>{try{return r?.result?.length===66?BigInt(r.result):null}catch{return null}};
const hashOk=x=>/^0x[0-9a-f]{64}$/i.test(x);
function decode(api,log){
 if(log.removed||!hashOk(log.transactionHash)||!hashOk(log.blockHash))throw Error("区块日志发生变化");
 const {name:kind,args}=api.parseLog(log);
 const e={kind,id:args.id,block:Number(BigInt(log.blockNumber)),index:Number(BigInt(log.logIndex)),hash:log.transactionHash,
  time:log.blockTimestamp?Number(BigInt(log.blockTimestamp)):null};
 if(kind==="OrderPlaced")return {...e,order:args.order.toObject()};
 if(kind==="OrderCancelled")return {...e,remaining:args.remaining};
 return {...e,...args.toObject()};
}
export class SnapshotReader {
 constructor(manifest,abi,run=rpcBatch){
  this.m=manifest;this.api=new Interface(abi);this.run=run;
  this.tokens=new Map(Object.values(TOKENS).map(t=>[t.address,t]));
  this.prev=null;
 }
 async events(start,end){
  if(start>end)return [];
  const q=["eth_getLogs",{address:this.m.contractAddress,fromBlock:toQuantity(start),toBlock:toQuantity(end)}];
  const [response]=await this.run([q]);
  if(response.error||response.result?.length>=1000){
   if(end-start<1)throw Error("区块日志不完整");
   const mid=Math.floor((start+end)/2);
   return [...await this.events(start,mid),...await this.events(mid+1,end)];
  }
  const logs=one(response);
  if(!Array.isArray(logs))throw Error("区块日志格式异常");
  const events=logs.map(l=>{
   const e=decode(this.api,l);
   if(addressOf(l.address)!==this.m.contractAddress||e.block<start||e.block>end)throw Error("日志超出查询范围");
   return e;
  });
  const missing=[...new Set(events.filter(e=>!e.time).map(e=>e.block))];
  if(missing.length){
   const blocks=await this.run(missing.map(n=>getBlock(toQuantity(n))));
   const times=new Map(missing.map((n,i)=>[n,Number(BigInt(one(blocks[i]).timestamp))]));
   events.forEach(e=>{e.time??=times.get(e.block)});
  }
  return events;
 }
 async assets(orders,tag){
  const addrs=[...new Set(orders.flatMap(o=>[o.tokenIn,o.tokenOut]))].filter(a=>!this.tokens.has(a));
  const raw=await this.run(addrs.flatMap(a=>["symbol","decimals"].map(fn=>call(token,a,fn,[],tag))));
  const assets=new Map(this.tokens);
  addrs.forEach((address,i)=>{
   let symbol="代币",decimals=null;
   try{symbol=token.decodeFunctionResult("symbol",one(raw[i*2]))[0].replace(/[^\w.\-\u4e00-\u9fa5]/gu,"").slice(0,10)||symbol}catch{}
   const d=uint(raw[i*2+1]);
   if(d!=null&&d<=77n)decimals=Number(d);
   const t={address,decimals,symbol:symbol+"·"+address.slice(2,8)+(decimals==null?"（原始单位）":"")};
   assets.set(address,t);
   if(decimals!=null)this.tokens.set(address,t);
  });
  return assets;
 }
 async sync(progress=()=>{}){
  const prev=this.prev,{contractAddress:target,deploymentBlock,runtimeHash}=this.m;
  const [chain,top,previous]=await this.run([["eth_chainId"],getBlock("latest"),prev?getBlock(prev.tag):["eth_getCode",target,"latest"]]);
  const header=one(top),head=Number(BigInt(header.number)),now=Number(BigInt(header.timestamp)),tag=toQuantity(head);
  if(BigInt(one(chain))!==CHAIN_ID||!hashOk(header.hash)||head<deploymentBlock||now<1)throw Error("链或区块校验失败");
  if(!prev&&keccak256(one(previous))!==runtimeHash)throw Error("合约代码校验失败");
  if(prev&&head<prev.head)throw Error("节点高度暂时落后");
  const stillValid=prev&&one(previous).hash===prev.hash&&(head!==prev.head||header.hash===prev.hash);
  if(stillValid&&head===prev.head)return prev;
  const events=stillValid?prev.events.slice():[];
  let start=stillValid?prev.head+1:deploymentBlock;
  const changed=new Set();
  for(;start<=head;start+=4000){
   progress("读取区块 "+start+" – "+Math.min(head,start+3999));
   const chunk=await this.events(start,Math.min(head,start+3999));
   events.push(...chunk);
   for(const e of chunk)changed.add(e.id);
  }
  let orders;
  try{orders=project(events,now)}
  catch(e){this.prev=null;throw e}
  const groups=fundingGroups(orders);
  const check=orders.filter(o=>!stillValid||changed.has(o.id)||o.active);
  progress("核对 "+orders.length+" 笔订单");
  const requests=check.map(o=>call(this.api,target,"state",[o.id],tag));
  for(const g of groups.values()){
   requests.push(call(token,g.token,"balanceOf",[g.maker],tag),call(token,g.token,"allowance",[g.maker,target],tag));
  }
  requests.push(getBlock(tag));
  const [results,assets]=await Promise.all([this.run(requests),this.assets(orders,tag)]);
  if(one(results.at(-1)).hash!==header.hash)throw Error("区块发生变化，等待重新同步");
  try{check.forEach((o,i)=>assertState(o,uint(results[i])))}
  catch(e){this.prev=null;throw e}
  let idx=check.length;
  for(const g of groups.values()){g.balance=uint(results[idx++]);g.allowance=uint(results[idx++])}
  for(const o of orders){
   o.from=assets.get(o.tokenIn);o.to=assets.get(o.tokenOut);
   if(o.active)o.funding=groups.get(fundingKey(o));
  }
  this.prev={head,now,tag,hash:header.hash,events,orders,groups};
  return this.prev;
 }
 // Caller and gas fields match the keeper. Only eth_call is allowed.
 async diagnose(o,snapshot){
  if(!o.active)return [];
  const sizes=lotSizes(o);
  const results=await this.run(sizes.map(part=>["eth_call",{
   from:this.m.executor,to:this.m.contractAddress,gas:toQuantity(625000),gasPrice:toQuantity(400000000000n),
   data:this.api.encodeFunctionData("fillOrder",[o,part,o.remaining])
  },snapshot.tag]));
  return sizes.map((part,i)=>{
   const r=results[i],g=o.funding;
   if(g?.balance!=null&&g.balance<part)return "卖出余额不足";
   if(g?.allowance!=null&&g.allowance<part)return "可用授权不足";
   try{
    if(!r.error)return "试算通过，实收 "+quantity(this.api.decodeFunctionResult("fillOrder",r.result)[0],o.to)+" "+o.to.symbol;
    const code=this.api.parseError(r.error.data)?.name;
    return ({BelowLimit:missedLimit(o.from,o.to),Expired:"订单已到期",InvalidPair:"交易池异常",Stale:"订单状态已变化",InvalidPart:"拆单数量不符",TransferFailed:"转账失败或额外扣款"})[code]??"无法确认";
   }catch{return "暂时无法确认"}
  });
 }
}
