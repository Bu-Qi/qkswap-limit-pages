import {id,toQuantity} from "ethers";
import {CHAIN_ID,pricePair,units,chartPrice} from "./domain.js";
import {rpcBatch} from "./public-rpc.js";

const SYNC=id("Sync(uint112,uint112)"),SWAP=id("Swap(address,uint256,uint256,uint256,uint256,address)");
const block=n=>["eth_getBlockByNumber",toQuantity(n),false];
const logs=(address,a,b)=>["eth_getLogs",{address,fromBlock:toQuantity(a),toBlock:toQuantity(b),topics:[[SYNC,SWAP]]}];
const same=(a,b)=>a?.toLowerCase()===b?.toLowerCase();
const fail=()=>{throw Error("未能核实交易池历史")};
const num=s=>{
 const n=Number(BigInt(s));
 if(!Number.isSafeInteger(n)||n<0)fail();
 return n;
};
function header(r,n){
 const h=r?.result;
 if(!h||num(h.number)!==n||!/^0x[0-9a-f]{64}$/i.test(h.hash))fail();
 return {time:num(h.timestamp),hash:h.hash};
}
const word=(data,n)=>BigInt("0x"+data.slice(n*64+2,n*64+66));
function price(data,axis){
 const a=word(data,axis.baseIndex),b=word(data,1-axis.baseIndex);
 return a&&b?Number(units(b,axis.quote.decimals))/Number(units(a,axis.base.decimals)):null;
}
// Topics are restricted to the current factory pair. Combine duplicate logs
// exactly once and preserve transaction order even within the same second.
export function decodeEvents(rows,axis,a,b,times=new Map()){
 const seen=new Map(),out=[];
 for(const log of rows){
  const height=num(log.blockNumber),index=num(log.logIndex),key=height+"/"+index;
  const sig=log.topics[0],sync=sig===SYNC;
  const t=times.get(height);
  if(height<a||height>b||!same(log.address,axis.pair)||log.removed||(!sync&&sig!==SWAP)||
     !/^0x[0-9a-f]+$/i.test(log.data)||log.data.length!==(sync?130:258)||
     (t&&t.hash!==log.blockHash))fail();
  const time=log.blockTimestamp?num(log.blockTimestamp):t?.time;
  if(!time||t&&t.time!==time)fail();
  if(seen.has(key)){
   const prev=seen.get(key);
   if(prev.blockHash!==log.blockHash||prev.data!==log.data||prev.topics[0]!==sig)fail();
   continue;
  }
  seen.set(key,log);
  const event={height,index,time};
  if(sync)event.price=price(log.data,axis);
  else{
   const i=1-axis.baseIndex;
   event.volume=Number(units(word(log.data,i)+word(log.data,i+2),axis.quote.decimals));
  }
  out.push(event);
 }
 out.sort((x,y)=>x.height-y.height||x.index-y.index);
 if(out.some((e,i)=>i&&out[i-1].time>e.time))fail();
 return out;
}
const chunk=3600;
export class PoolHistory{
 constructor(run=rpcBatch){this.run=run;this.cache=new Map()}
 async rows(axis,a,b,r){
  if(Array.isArray(r?.result)&&r.result.length<1000)return r.result;
  if(b-a<2||!Array.isArray(r?.result)&&![-32005,-32000,-32002].includes(r?.error?.code))fail();
  const mid=Math.floor((a+b)/2);
  const [l,h]=await this.run([logs(axis.pair,a,mid),logs(axis.pair,mid+1,b)]);
  return [...await this.rows(axis,a,mid,l),...await this.rows(axis,mid+1,b,h)];
 }
 async range(axis,a,b,prior){
  const requests=[["eth_chainId"],block(a),block(b),logs(axis.pair,a,b)];
  if(prior)requests.push(block(prior.head));

  const [chain,first,last,raw,anchor]=await this.run(requests);
  if(BigInt(chain.result)!==CHAIN_ID)fail();
  if(prior&&header(anchor,prior.head).hash!==prior.hash)return null;
  const l=header(first,a),h=header(last,b),times=new Map([[a,l],[b,h]]);
  const rows=await this.rows(axis,a,b,raw);
  const missing=[...new Set(rows.filter(e=>!e.blockTimestamp&&!times.has(num(e.blockNumber))).map(e=>num(e.blockNumber)))];
  if(missing.length){
   if(missing.some(n=>n<a||n>b))fail();
   const blocks=await this.run(missing.map(block));
   missing.forEach((n,i)=>times.set(n,header(blocks[i],n)));
  }
  const events=decodeEvents(rows,axis,a,b,times);
  if(l.time>h.time||events[0]?.time<l.time||events.at(-1)?.time>h.time)fail();
  // The public node may prune historical state. Start at the first real
  // reserve observation instead of assuming today’s price in older bars.
  const seed=null;
  return {first:a,head:b,start:l.time,end:h.time,hash:h.hash,events,seed};
 }
 async load(m,from,to,step,emit,active){
  const head=num(m.block),{base,quote}=pricePair(from,to);
  if(!same(m.token0,base.address)&&!same(m.token0,quote.address))fail();
  const axis={pair:m.pair,base,quote,baseIndex:same(m.token0,base.address)?0:1};
  const key=m.pair+"/"+base.address,now=chartPrice(m,from,to);
  let tape=this.cache.get(key);
  if(tape&&(head<tape.head||head-tape.head>chunk))tape=null;
  const publish=()=>{
   const close=tape.events.findLast(e=>e.price!==undefined)?.price??tape.seed;
   if(close!=null&&Math.abs(close/now-1)>1e-10){this.cache.delete(key);fail()}
   if(!tape.events.length)tape.seed=now;
   // Limit retained memory in long-running tabs. A boundary price is kept
   // separately, never counted as a new swap.
   const cutoff=tape.end-84*14400;
   if(tape.start<cutoff){
    const first=tape.events.findIndex(e=>e.time>=cutoff);
    const n=first<0?tape.events.length:first;
    const past=tape.events.slice(0,n);
    const seed=past.findLast(e=>e.price!==undefined)?.price??tape.seed;
    tape={...tape,start:cutoff,seed,events:tape.events.slice(n)};
   }
   if(this.cache.size>=3&&!this.cache.has(key))this.cache.delete(this.cache.keys().next().value);
   this.cache.set(key,tape);emit(tape);
  };
  if(tape&&head>tape.head){
   const next=await this.range(axis,tape.head+1,head,tape);
   if(!active())return;
   tape=next?{...tape,head,hash:next.hash,end:next.end,events:tape.events.concat(next.events)}:null;
  }
  if(!tape){
   const n=Math.min(chunk,Math.ceil(80*step/19));
   tape=await this.range(axis,Math.max(0,head-n+1),head);
   if(!active())return;
  }
  publish();
  // Load recent bars first. Longer intervals backfill only on demand and
  // reuse the same ordered observations across timeframe and side changes.
  const start=tape.end-80*step;
  for(let i=0;i<12&&tape.start>start&&tape.first>0;i++){
   const length=Math.max(1,tape.head-tape.first);
   const seconds=Math.max(5,(tape.end-tape.start)/length);
   let needed=Math.min(tape.first,Math.ceil((tape.start-start)/seconds)+12);
   const requests=[];
   for(let hi=tape.first-1;needed>0&&requests.length<2;){
    const width=Math.min(chunk,needed);
    requests.push(this.range(axis,hi-width+1,hi));hi-=width;needed-=width;
   }
   const prior=await Promise.all(requests);
   if(!active())return;
   for(const p of prior){
    if(p.end>tape.start)fail();
    tape={...tape,first:p.first,start:p.start,seed:p.seed,events:p.events.concat(tape.events)};
   }
   publish();
  }
 }
}
