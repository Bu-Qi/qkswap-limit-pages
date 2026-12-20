import test from 'node:test';
import assert from 'node:assert/strict';
import {expiryInfo,priceOffset,pairOptions,samePair,timeLeft} from '../web/src/ticket.js';
import {TOKENS,quote,buildTerms,unitPrice} from '../web/src/domain.js';
import {quoteOrder,fixedTax,quoteFee} from '../web/src/pricing.js';
import {fillTracker,chimeSamples} from '../web/src/fill-audio.js';
import {makePublicRpc,nodePreference} from '../web/src/read-node.js';
test('first visit uses the browser-compatible read endpoint without overwriting saved choices',()=>{
 const old=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
 const data=new Map();
 try{
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)}});
  assert.equal(makePublicRpc().id,"qkirpc1");
  nodePreference("history","rpc2");
  assert.equal(nodePreference("market"),"qkirpc1");
  assert.equal(nodePreference("history"),"rpc2");
 }finally{if(old)Object.defineProperty(globalThis,'localStorage',old);else delete globalThis.localStorage}
});
const {WQKI,USDT,CCT,LUC}=TOKENS;
test('expiry uses the picked period in seconds, date rolls over at UTC+8',()=>{
 const t=Date.parse('2026-12-31T15:40:00Z')/1000;
 for(const [value,label,until]of [[3600,"1 小时","2027/01/01 00:40"],[86400,"24 小时","2027/01/01 23:40"],[604800,"7 天","2027/01/07 23:40"],[2592000,"30 天","2027/01/30 23:40"]]){
  assert.deepEqual(expiryInfo(String(value),t),{duration:value,label,until});
 }
 assert.throws(()=>expiryInfo(undefined,t));assert.throws(()=>expiryInfo(60,t));
 assert.equal(timeLeft(100),"剩 1分钟");
});
test('price keys use a static net price and round toward a better limit',()=>{
 assert.equal(priceOffset('0.0105',5,false),'0.011025');
 assert.equal(priceOffset('2.125',3,true),'2.06125');
 assert.equal(priceOffset('1.1111111111111111',1,true),'1.09999999');
 assert.equal(priceOffset('1.1111111111111111',1,false),'1.12222223');
 assert.throws(()=>priceOffset('0.000000000000000000000000000001',5,true));
 assert.throws(()=>priceOffset('0',0,false));
});
test('selector keeps pairs distinct by address; both directions filter to the same market',()=>{
 const choices=pairOptions(Object.values(TOKENS));
 assert.equal(choices.length,5);
 assert(choices.every(({quote})=>[WQKI,USDT].includes(quote)));
 assert(samePair(CCT,WQKI,WQKI,CCT));
 assert(!samePair(CCT,WQKI,WQKI,LUC));
 assert(!samePair(CCT,WQKI,WQKI,{...CCT,address:LUC.address}));
});
test('static output-fee trigger reaches minOut at the smallest possible reserve',async()=>{
 const m={rin:2000n*10n**18n,rout:4100n*10n**6n,spot:2.05};
 for(const feeCarry of [0n,99n,103n,411n,499n]){
  const o={...buildTerms({amount:"11",price:"2.08",from:WQKI,to:USDT,ref:"0x1111111111111111111111111111111111111111",maxParts:5}),from:WQKI,to:USDT,quoteFee:true,feeCarry};
  const q=await quoteOrder(o,m,(_,n)=>fixedTax(n));
  for(const l of q.lots){
   const r=BigInt(l.trigger.split('.')[0])*1000000000000n+BigInt((l.trigger.split('.')[1]||'').padEnd(12,'0'));
   const target=r*2000n/1000000n;
   assert.equal(unitPrice(m.rin,target,WQKI,USDT,true),l.trigger);
   const at=b=>{const out=quote(l.credit,m.rin,b);return out-quoteFee(out,o.referrer,feeCarry).fee};
   assert(at(target)>=l.required);assert(at(target-1n)<l.required);
  }
 }
});
test('first successful read, retries, delayed book, expired records and wallet switches do not replay fills',()=>{
 const track=fillTracker(),order={id:"o1",maker:"me",fills:[{hash:"a"}]};
 const a={contract:"a",orders:[order]},b={contract:"b",orders:[]};
 const desk={account:"me",books:[a,b],failedBooks:[b]};
 assert.equal(track(desk),0);
 order.fills.push({hash:"b"});assert.equal(track(desk),1);
 assert.equal(track(desk),0);b.orders=[structuredClone(order)];desk.failedBooks=[];
 assert.equal(track(desk),0);a.orders=[];assert.equal(track(desk),0);
 a.orders=[order];assert.equal(track(desk),0);
 order.fills.push({hash:"c"});b.orders[0].fills.push({hash:"d"});assert.equal(track(desk),2);
 desk.account="other";assert.equal(track(desk),0);desk.account="me";assert.equal(track(desk),0);
 assert.equal(track({account:"me",orders:[]}),0);
});
test('short chime has no clipping or abrupt ends at phone sample rates',()=>{
 for(const rate of [44100,48000]){
  const f=chimeSamples(rate);
  assert.equal(f.length,.64*rate);assert(f[0]===0&&f.at(-1)===0);
  const peak=f.reduce((mx,x)=>Math.max(mx,Math.abs(x)),0);assert(peak>.08&&peak<.24);
 }
});
