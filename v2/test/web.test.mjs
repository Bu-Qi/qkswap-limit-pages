import assert from "node:assert/strict";
import {test} from "node:test";
import {fileURLToPath} from "node:url";
import {readFileSync} from "node:fs";
import {buildTerms,fees,quote,units,approvalSteps,ZERO,TOKENS,unexpired} from "../web/src/domain.js";
import {Desk,demoRef} from "../web/src/demo.js";
const {WQKI,USDT}=TOKENS;
const base={from:WQKI,to:USDT,ref:demoRef,maker:"0x2222222222222222222222222222222222222222",maxParts:5,price:"0.025",amount:"1000"};
test("front end uses maker net output, rounds up across 18 and 6 decimals",()=>{
 const o=buildTerms(base),f=fees(o,o.amountIn);
 assert.equal(units(o.minOut,6),"25");
 assert.equal(units(o.minFill,18),"200");
 assert.equal(units(f.fee,18),"10");assert.equal(units(f.platform,18),"8");assert.equal(units(f.reward,18),"2");
 assert.equal(units(f.net,18),"990");
 const a=buildTerms({...base,price:"0.02500000000000000000001"});assert.equal(a.minOut,25_000_001n);
 const b=buildTerms({...base,price:"0.02499999999999999999999",from:USDT,to:WQKI,amount:"10"});
 assert.equal(b.minOut,400n*10n**18n+1n);
});
test("precise input validation, self-invite and token conflict",()=>{
 for(const m of [{from:USDT},{amount:"1e6"},{price:"0"},{ref:base.maker},{ref:"0xabc"},{maxParts:0},{maxParts:3.3},{maxParts:51},{amount:"0.00000000000000000001"}])assert.throws(()=>buildTerms({...base,...m}));
 const o=buildTerms({...base,ref:"",maxParts:1});
 assert.equal(o.referrer,ZERO);assert.equal(o.amountIn,o.minFill);
 const f=fees(o,o.amountIn);assert.equal(f.platform,f.fee);assert.equal(f.reward,0n);
 assert.deepEqual(approvalSteps(3n,5n),[0n,5n]);assert.deepEqual(approvalSteps(5n,5n),[]);
});
test("simulation only credits the actual part, rounds and conserves balances across repeated splits",async()=>{
 const d=new Desk();
 const entry=await d.place(buildTerms(base),WQKI,USDT,3600);
 const a=await d.balance(WQKI),b=await d.balance(USDT);
 assert.equal(await d.match(entry,"normal"),null);
 const one=await d.match(entry,"thin");
 assert(one && one.part>=entry.minFill && entry.remaining>=entry.minFill);
 assert(one.out*entry.amountIn>=entry.minOut*one.part);
 const two=await d.match(entry,"full");
 assert(two && two.out*entry.amountIn>=entry.minOut*two.part);
 assert.equal(one.part+two.part,entry.amountIn);assert.equal(one.fee+two.fee,entry.amountIn/100n);assert.equal(one.reward+two.reward,entry.amountIn/500n);
 assert.equal(await d.balance(WQKI),a-entry.amountIn);assert.equal(await d.balance(USDT),b+entry.received);
 assert(!unexpired(entry,0));await assert.rejects(d.match(entry,"full"));
});
test("no fills below limit with splitting disabled or after cancellation",async()=>{
 const d=new Desk(),o=await d.place(buildTerms({...base,maxParts:1}),WQKI,USDT,3600);
 assert.equal(await d.match(o,"thin"),null);
 await d.cancel(o);assert.equal(o.fills.length,0);await assert.rejects(d.match(o,"full"));
});
test("preview has unique IDs and disallows wallet and network requests",()=>{
 const html=readFileSync(new URL("../web/docs/index.html",import.meta.url),"utf8");
 const ids=[...html.split("<script>")[0].matchAll(/ id="([^"]+)"/g)].map(m=>m[1]);
 assert.equal(new Set(ids).size,ids.length);
 assert(!/eth_sendTransaction|eth_requestAccounts|window\.ethereum|eth_sign|personal_sign/.test(html));
 assert(html.includes("connect-src 'none'"));
});
test("cumulative fees remain exact for many split sizes",()=>{
 let seed=552;
 for(let i=0;i<1000;i++){
  seed=(seed*48271)%2147483647;
  const o={amountIn:BigInt(seed)+2000n,referrer:demoRef};
  let remaining=o.amountIn,fee=0n,reward=0n;
  for(let n=8;n>=1;n--){
   const lot=remaining/BigInt(n);
   const f=fees(o,lot,remaining);
   fee+=f.fee;reward+=f.reward;remaining-=lot;
  }
  assert.equal(fee,o.amountIn/100n);assert.equal(reward,o.amountIn/500n);
 }
});
test("LUC and CCT keep their own decimals and a referral share is never added on top",()=>{
 const o=buildTerms({...base,from:TOKENS.LUC,to:TOKENS.CCT,amount:"1000",price:"1.04321234"});
 assert.equal(o.amountIn,1000000n);assert.equal(o.minOut,104321234000n);
 const f=fees(o,o.amountIn);assert.equal(f.platform,8000n);assert.equal(f.reward,2000n);
 assert.equal(f.platform+f.reward+f.net,o.amountIn);
 assert.throws(()=>buildTerms({...base,from:TOKENS.LUC,amount:"12.1234"}));
});
