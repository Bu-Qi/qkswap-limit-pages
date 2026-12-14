import test from "node:test";
import assert from "node:assert/strict";
import {TOKENS,ZERO,amountOf,buildTerms,quote,unitPrice} from "../web/src/domain.js";
import {fixedTax,quoteOrder,quoteFee} from "../web/src/pricing.js";
import {quoteBaseForNet} from "../web/src/cct-limit.js";
import {quoteView,cctSpotLine} from "../web/src/quote-view.js";

const {CCT,USDT,WQKI}=TOKENS,ref="0x1111111111111111111111111111111111111111";
const terms=(a,b,p,n="10",count=5)=>({...buildTerms({from:a,to:b,amount:n,price:p,maxParts:count,ref}),from:a,to:b,quoteFee:true});
const market=(a,b)=>({rin:amountOf("2000",a.decimals),rout:amountOf("3200",b.decimals),spot:1.6});
const rates=async(side,n)=>fixedTax(n,side==="sell"?1250n:340n);
test("smallest gross quote base matches incremental floor fees and minimum trade sizes",()=>{
 for(const carry of [0n,1n,50n,97n,99n,101n,199n,400n,499n]){
  for(const invite of [ref,ZERO])for(const n of [1n,99n,100n,101n,495n,498n,999n,1000n,124089n,10n**23n]){
   const base=quoteBaseForNet(n,carry,invite!==ZERO);
   const valid=v=>{const x=quoteFee(v,invite,carry);return x.valid&&v-x.fee>=n};
   assert(valid(base));assert(!valid(base-1n));
  }
 }
});
test("editing only the limit moves the implied raw spot in both directions; current spot and execution estimate stay put",async()=>{
 for(const [a,b] of [[CCT,USDT],[USDT,CCT],[CCT,WQKI],[WQKI,CCT]]){
  const m=market(a,b),tax=(s,v)=>s==="sell"&&a===CCT||s==="buy"&&b===CCT?rates(s,v):fixedTax(v);
  const x=await quoteOrder(terms(a,b,"0.81"),m,tax),y=await quoteOrder(terms(a,b,"1.22"),m,tax);
  const before=quoteView(x),after=quoteView(y);
  assert.match(before,/限价对应池价（未扣费）/);assert.match(before,/当前池价（未扣费）/);assert.match(before,/最小拆单/);
  assert.notEqual(before.split('class="poolSpot"')[0],after.split('class="poolSpot"')[0]);
  assert.equal(cctSpotLine(x.market,a,b),cctSpotLine(y.market,a,b));
  for(const [i,l] of x.lots.entries()){
   assert.equal(l.netPrice,y.lots[i].netPrice);
   assert(Number(l.limitPool.price)<Number(y.lots[i].limitPool.price));
   assert.equal(l.limitPool.price,unitPrice(m.rin,l.limitPool.target,a,b,true));
   assert.equal(l.limitPool.partialTax,false);
   const at=r=>{
    const gross=quote(l.credit,m.rin,r);
    return a===CCT?gross-quoteFee(gross,ref).fee:gross-gross*340n/10000n;
   };
   assert(at(l.limitPool.target)>=l.required);
   assert(at(l.limitPool.target-1n)<l.required);
  }
  assert.notEqual(x.lots[0].limitPool.price,x.lots[1].limitPool.price);
 }
});
test("dynamic tax and settlement are conditional only, retaining fee carry and current reserves",async()=>{
 const o={...terms(CCT,USDT,"0.43"),feeCarry:499n},m=market(CCT,USDT);
 const q=await quoteOrder(o,m,(s,n)=>s==="sell"?{...fixedTax(n,8576n),dynamic:true,linked:true,settling:true,addIn:10000n,takeOut:400n}:fixedTax(n));
 for(const l of q.lots){
  assert.equal(l.trigger,null);assert(l.limitPool.variable);
  const at=r=>{const gross=quote(l.credit,m.rin+10000n,r-400n);return gross-quoteFee(gross,ref,499n).fee};
  assert(at(l.limitPool.target)>=l.required&&at(l.limitPool.target-1n)<l.required);
 }
 assert.match(quoteView(q),/按当前税率/);
});
test("missing wallet tax never invents an executable price and no input cannot leave a previous limit",async()=>{
 const o=terms(CCT,USDT,"0.43","10",1),m=market(CCT,USDT);
 const q=await quoteOrder(o,m,()=>({unavailable:"连接钱包"}));
 assert.equal(q.lots[0].meets,undefined);assert(q.lots[0].limitPool.partialTax);
 assert.match(quoteView(q),/未计 CCT 税/);assert.doesNotMatch(quoteView(q),/最小拆单 ·/);
 const empty=await quoteOrder({...o,minOut:null},m,()=>({unavailable:"连接钱包"}));
 assert.doesNotMatch(quoteView(empty),/限价对应池价/);
 assert.equal(cctSpotLine(m,WQKI,USDT),"");
 const fake={...CCT,address:ref};
 const other=await quoteOrder({...o,from:fake,quoteFee:false},m,(_,n)=>fixedTax(n));
 assert.equal(other.lots[0].limitPool,null);
});
