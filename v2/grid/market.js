import {getAddress,decodeBytes32String,AbiCoder,id,toQuantity} from "ethers";
import {rpcBatch} from "../web/src/public-rpc.js";
import {TOKENS,FACTORY,CHAIN_ID,ZERO} from "../web/src/domain.js";
import {spot} from "./engine.js";

const abi=AbiCoder.defaultAbiCoder();
const sync=id("Sync(uint112,uint112)");
const call=(to,data,height)=>["eth_call",{to,data},height];
const header=height=>["eth_getBlockByNumber",height,false];
function read(reply){
 if(reply?.result==null||reply.error)throw Error("节点读取失败，请检查网络和合约地址");
 return reply.result;
}
function address(v){
 try{
  const addr=getAddress(String(v).trim());
  if(addr!==ZERO)return addr;
 }catch{}
 throw Error("请填写有效的非零合约地址");
}
function decoded(type,reply){
 try{return abi.decode([type],read(reply))[0]}
 catch{throw Error("合约返回异常，请核对交易对和代币地址")}
}
function factoryQuery(a,b,tag){
 return call(FACTORY,"0xe6a43905"+abi.encode(["address","address"],[a,b]).slice(2),tag);
}
function token(addr,precision,ticker){
 const decimals=Number(decoded("uint8",precision));
 if(decimals>36)throw Error("模拟暂支持 0 至 36 位代币精度");
 const known=Object.values(TOKENS).find(t=>t.address===addr);
 if(known){
  if(known.decimals!==decimals)throw Error("常用代币的精度与链上不符");
  return {...known};
 }
 let name;
 try{name=decoded("string",ticker)}catch{try{name=decodeBytes32String(read(ticker))}catch{}}
 const safe=String(name||"").replace(/[^a-zA-Z0-9._\u4e00-\u9fff-]/g,"").slice(0,10);
 // Unverified tickers are always distinguished from the built-in addresses.
 return {address:addr,symbol:(safe||"币")+"·"+addr.slice(-4),decimals};
}
function reserves(reply){
 let a,b;
 try{[a,b]=abi.decode(["uint112","uint112"],read(reply))}
 catch{throw Error("无法读取储备量，请使用 QKSwap V2 池地址")}
 if(a<=0n||b<=0n)throw Error("池子暂无流动性");
 return [a,b];
}
function at(pool,reply,head){
 const [r0,r1]=reserves(reply);
 const p={...pool,x:pool.base0?r0:r1,y:pool.base0?r1:r0,...head};
 spot(p);
 return p;
}
function checkHeader(reply,now){
 const h=read(reply);
 const block=Number(h.number),time=Number(h.timestamp);
 if(!Number.isSafeInteger(block)||block<=0||!Number.isSafeInteger(time)||time<=0||!/^0x[\da-f]{64}$/i.test(h.hash))
  throw Error("节点返回无效区块");
 if(now!==undefined&&(now-time>150||time-now>60))throw Error("区块时间异常，已跳过本次采样，请检查设备时间和节点");
 return {block,time,hash:h.hash};
}
function verify(reply,h){
 const pinned=checkHeader(reply);
 if(h.hash!==pinned.hash||h.block!==pinned.block||h.time!==pinned.time)throw Error("区块发生变化，请重新读取");
}
export function reader(rpc=rpcBatch,clock=()=>Math.floor(Date.now()/1000)){
 async function latest(){
  const [chain,head]=await rpc([["eth_chainId"],header("latest")]);
  if(BigInt(read(chain))!==CHAIN_ID)throw Error("节点没有连接到 QKI 主网");
  return checkHeader(head,clock());
 }
 async function resolve({pair,base,quote,flip=false}){
  let a,b;
  if(pair)pair=address(pair);
  else{
   a=address(base);b=address(quote);
   if(a===b)throw Error("两种代币地址必须不同");
  }
  const head=await latest(),tag=toQuantity(head.block);
  if(!pair){
   const [r]=await rpc([factoryQuery(a,b,tag)]);
   pair=decoded("address",r);
   if(pair===ZERO)throw Error("QKSwap 工厂未找到这两个币的直连池");
  }
  const [t0,t1,rs]=await rpc([call(pair,"0x0dfe1681",tag),call(pair,"0xd21220a7",tag),call(pair,"0x0902f1ac",tag)]);
  const addr0=address(decoded("address",t0)),addr1=address(decoded("address",t1));
  if(addr0===addr1||a&&(![addr0,addr1].includes(a)||![addr0,addr1].includes(b)))throw Error("池内代币与所选交易对不一致");
  const [verified,d0,s0,d1,s1,end]=await rpc([factoryQuery(addr0,addr1,tag),
   ...[addr0,addr1].flatMap(addr=>[call(addr,"0x313ce567",tag),call(addr,"0x95d89b41",tag)]),header(tag)]);
  verify(end,head);
  if(decoded("address",verified)!==pair)throw Error("该池未通过 QKSwap 工厂核验");
  const x=token(addr0,d0,s0),y=token(addr1,d1,s1);
  let base0=a?a===addr0:!flip;
  if(addr0===TOKENS.USDT.address)base0=false;
  if(addr1===TOKENS.USDT.address)base0=true;
  if(clock()-head.time>150)throw Error("快照已过期，请刷新行情");
  return at({base:base0?x:y,quote:base0?y:x,pair,base0},rs,head);
 }
 async function observe(pool){
  const h=await latest(),tag=toQuantity(h.block);
  if(h.block<pool.block)throw Error("节点区块落后，请稍后再试");
  if(h.block===pool.block&&h.hash!==pool.hash)throw Error("检测到区块变化，请重新创建模拟");
  if(h.block===pool.block)return pool;
  const [r,end,prev]=await rpc([call(address(pool.pair),"0x0902f1ac",tag),header(tag),header(toQuantity(pool.block))]);
  verify(end,h);verify(prev,pool);
  if(clock()-h.time>150)throw Error("快照已过期");
  return at(pool,r,h);
 }
 // Use only the last Sync in each block. Never assume a fill at an intra-block price.
 async function history(pool,span=1200){
  if(![1200,3600].includes(span))throw Error("请选择回放区间");
  const h=await latest(),first=h.block-span,from=toQuantity(first),to=toQuantity(h.block);
  const pair=address(pool.pair);
  const [begin,initial,tail,events]=await rpc([header(from),call(pair,"0x0902f1ac",from),
    call(pair,"0x0902f1ac",to),["eth_getLogs",{address:pair,fromBlock:toQuantity(first+1),toBlock:to,topics:[sync]}]]);
  const start=checkHeader(begin);
  if(first!==start.block||start.time>=h.time)throw Error("历史区块范围有误");
  const rows=read(events);
  if(!Array.isArray(rows)||rows.length>=10000)throw Error("事件过多，请缩短回放区间");
  const byBlock=new Map();
  for(const row of rows){
   const n=Number(row.blockNumber),i=Number(row.logIndex);
   if(row.removed||address(row.address)!==pair||row.topics?.[0]!==sync||!Number.isSafeInteger(n)||n<=first||n>h.block||!Number.isSafeInteger(i)||i<0)
    throw Error("历史事件异常，请重新读取");
   if(!byBlock.has(n)||i>byBlock.get(n).i)byBlock.set(n,{i,data:row.data,hash:row.blockHash,time:Number(row.blockTimestamp)||null});
  }
  const [startCheck,endCheck]=await rpc([header(from),header(to)]);
  verify(startCheck,start);verify(endCheck,h);
  const last=at(pool,tail,h);
  const steps=Array.from(byBlock.keys()).sort((a,b)=>a-b).map(block=>
   at(pool,{result:byBlock.get(block).data},{block,hash:byBlock.get(block).hash,time:byBlock.get(block).time}));
  // Public RPC nodes may have pruned historical state. Start at the first
  // actual observation in that case. Don't project that price back in time.
  const truncated=!!initial.error||!initial.result||initial.result==="0x";
  if(truncated&&!steps.length)throw Error("此区间没有可用的储备记录，请扩大区间或更换池子");
  const origin=truncated?steps.shift():at(pool,initial,start);
  const close=steps.at(-1)||origin;
  if(close.x!==last.x||close.y!==last.y)throw Error("事件与期末储备不一致，请重新读取");
  return {origin,steps,last,truncated,span};
 }
 return {resolve,observe,history};
}
