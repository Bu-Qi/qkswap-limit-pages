import test from "node:test";
import assert from "node:assert/strict";
import {id,toBeHex,toQuantity} from "ethers";
import {TOKENS,CHAIN_ID} from "../web/src/domain.js";
import {candles,chinaTime,periods} from "../web/src/candles.js";
import {decodeEvents,PoolHistory} from "../web/src/history.js";
import {plot} from "../web/src/plot.js";
import {Desk} from "../web/src/demo.js";
const {WQKI,USDT,CCT}=TOKENS;
const pair=toBeHex(12,20),hash=n=>toBeHex(n,32);
const axis={base:WQKI,quote:USDT,pair,baseIndex:0};
const sync=id("Sync(uint112,uint112)"),swap=id("Swap(address,uint256,uint256,uint256,uint256,address)");
function log(height,index,time,topic,amounts){
 return {blockNumber:toQuantity(height),blockTimestamp:time==null?null:toQuantity(time),blockHash:hash(height),
  address:pair,logIndex:toQuantity(index),topics:[topic],data:"0x"+amounts.map(n=>hash(n).slice(2)).join("")};
}
const reserve=(h,i,t,amount)=>log(h,i,t,sync,[10n**18n,BigInt(amount)*1000000n]);
test("ordered Sync events form OHLC, only Swap contributes volume and empty buckets remain quiet",()=>{
 const first=reserve(1,1,300,3),a=reserve(2,0,900,5),b=reserve(2,1,900,2),c=reserve(3,0,1100,4);
 const buy=log(2,2,900,swap,[0,11000000,123,0]),sell=log(3,1,1100,swap,[125,0,0,3000000]);
 const events=decodeEvents([c,a,buy,b,first,a,buy,sell],axis,1,3);
 const bars=candles({events,start:300,end:1199},300);
 assert.equal(bars.length,3);assert.equal(bars[0].volume,0);
 assert.deepEqual(bars[1],{time:600,open:3,close:3,high:3,low:3,swaps:0,volume:0,updates:0});
 assert.deepEqual(bars[2],{time:900,open:3,close:4,high:5,low:2,swaps:2,volume:14,updates:3});
 const wide=candles({events,start:0,end:1199},900);
 assert.equal(wide[1].open,3);assert.equal(wide[1].volume,14);
 assert.equal(chinaTime(0),"01/01 08:00");assert.equal(chinaTime(16*3600),"01/02 00:00");
});
test("USDT as token0 uses correct decimals, quotes the other asset, and counts either flow direction",()=>{
 const reversed={...axis,baseIndex:1,base:CCT};
 const rows=[log(1,0,1,sync,[34000,200000000]),log(1,1,1,swap,[68000,0,0,100]),log(1,2,1,swap,[0,50,500000,0])];
 const events=decodeEvents(rows,reversed,1,1);
 assert.equal(events[0].price,.017);assert.equal(events[1].volume,.068);assert.equal(events[2].volume,.5);
});
test("unknown history stays blank, rejects malformed, removed, conflicting or foreign logs",()=>{
 assert.deepEqual(candles({events:[],start:0,end:901},300),[]);
 const x=reserve(1,0,15,2);
 for(const invalid of [{removed:true},{address:"other"},{data:"0x"},{blockNumber:"0x2"},{blockTimestamp:null}]){
  assert.throws(()=>decodeEvents([{...x,...invalid}],axis,1,1));
 }
 assert.throws(()=>decodeEvents([x,reserve(1,0,15,4)],axis,1,1));
 assert.throws(()=>decodeEvents([x],axis,1,1,new Map([[1,{hash:hash(2),time:15}]])));
});
test("history reads only new blocks, recovers from a branch change and preserves USDT on a reversal",async()=>{
 let fork=0,price=2;
 const ranges=[];
 const mock=async tasks=>tasks.map(([method,q])=>{
  if(method==="eth_chainId")return {result:toQuantity(CHAIN_ID)};
  if(method==="eth_getBlockByNumber"){
   const h=Number(q);
   return {result:{number:q,hash:hash(h+fork),timestamp:toQuantity(h*24)}};
  }
  assert.equal(method,"eth_getLogs");ranges.push([Number(q.fromBlock),Number(q.toBlock)]);
  const h=Number(q.toBlock);
  const e=reserve(h,1,null,price);e.blockHash=hash(h+fork);
  return {result:[e]};
 });
 const reader=new PoolHistory(mock);
 const m=n=>({block:toQuantity(n),spot:price,pair,token0:WQKI.address});
 let got;
 const emit=x=>{got=x};
 await reader.load(m(5000),WQKI,USDT,900,emit,()=>true);
 assert.equal(got.events[0].time,120000);assert.equal(ranges.length,1);
 await reader.load({...m(5000),spot:.5},USDT,WQKI,900,emit,()=>true);
 assert.equal(ranges.length,1);assert.equal(got.events[0].price,2);
 price=3;await reader.load(m(5001),WQKI,USDT,900,emit,()=>true);
 assert.deepEqual(ranges.at(-1),[5001,5001]);assert.equal(got.events.length,2);
 fork=35;price=4;await reader.load(m(5002),WQKI,USDT,900,emit,()=>true);
 assert.equal(got.events.length,1);assert.equal(got.events[0].price,4);
 assert.equal(ranges.at(-1)[0],1403);
 await reader.load(m(5003),WQKI,USDT,900,()=>assert.fail("stale result"),()=>false);
 await assert.rejects(reader.load({...m(5003),spot:5},WQKI,USDT,900,emit,()=>true));
 assert.equal(got.head,5002);
});
test("all four intervals render candles, volume, trend and inspection, with consistent demo pricing",async()=>{
 const d=new Desk();
 for(const step of periods){
  let data;
  await d.history({spot:.5},USDT,WQKI,step,v=>{data=v});
  const bars=candles(data,step).slice(-40);
  assert.equal(bars.at(-1).close,2);
  for(const w of [255,332,704]){
   const v=plot(bars,w,210,step,false,2,true);
   assert(v.mark);assert.match(v.html,/class="candle"/);assert.match(v.html,/volumeBar/);
   assert(!v.html.includes("NaN"));assert(v.inspect(v.at(w-1)).includes("circle"));
   const path=plot(bars,w,210,step,true,40,true);
   assert(!path.mark);assert.match(path.html,/trendLine/);
   assert(!path.html.includes('class="candle"'));
  }
 }
});
test("rate outside a quiet range does not flatten the plot or draw a fabricated trade",()=>{
 const bars=candles({start:0,end:999,events:[],seed:2.4},300);
 const v=plot(bars,315,175,300,false,80,true);
 assert(!v.mark);assert(!v.html.includes("NaN"));assert(!v.html.includes("volumeBar"));
 assert(v.html.includes("quiet"));assert.equal(v.at(-1),0);
});
