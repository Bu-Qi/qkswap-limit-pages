import test from "node:test";
import assert from "node:assert/strict";
import {parseUnits} from "ethers";
import {TOKENS,pricePair,chartPrice,priceOf,unitPrice,buildTerms,units,ceil,quote,missedLimit} from "../web/src/domain.js";
import {quoteOrder,fixedTax} from "../web/src/pricing.js";
import {quoteView} from "../web/src/quote-view.js";
import {Desk} from "../web/src/demo.js";
import {netPrice,executionPrice,toCSV} from "../web/src/stats-data.js";
const {WQKI,CCT,LUC,USDT}=TOKENS;
const assets=[WQKI,CCT,LUC];
const terms=(from,to,amount,price)=>({...buildTerms({from,to,price,amount,maxParts:5}),from,to});
const plain=(_side,n)=>fixedTax(n);

test("USDT orders use a maximum purchase price and a minimum sale price for all three assets",()=>{
 for(const asset of assets){
  const buy=terms(USDT,asset,"23","2.3"),sell=terms(asset,USDT,"10","2.4");
  assert.equal(buy.amountIn,23000000n);
  assert.equal(buy.minOut,10n*10n**BigInt(asset.decimals));
  assert.equal(sell.minOut,24000000n);
  assert.equal(priceOf(buy,USDT,asset),"2.3");assert.equal(priceOf(sell,asset,USDT),"2.4");
  assert.equal(pricePair(USDT,asset).side,"最高买价");assert.equal(pricePair(asset,USDT).side,"最低卖价");
  assert.equal(pricePair(USDT,asset).unit,"USDT / "+asset.symbol);
  assert.equal(chartPrice({spot:1/2.4},USDT,asset),2.4);
  assert.equal(chartPrice({spot:2.4},asset,USDT),2.4);
  assert.equal(missedLimit(USDT,asset),"实际买价高于上限");
  for(const p of ["0","0.0","1e-5","-2","", "0."+"0".repeat(31)+"2"])
   assert.throws(()=>terms(USDT,asset,"23",p));
 }
});
test("does not change cross rates or trust an unverified address with the same ticker",()=>{
 const other={...WQKI,address:"0x1111111111111111111111111111111111111111"};
 const otherUSDT={...USDT,address:other.address};
 for(const [a,b] of [[WQKI,CCT],[LUC,WQKI],[USDT,other],[otherUSDT,WQKI]]){
  assert.equal(pricePair(a,b).buy,false);
  assert.equal(chartPrice({spot:0.43},a,b),0.43);
  const o=terms(a,b,"100","0.43");
  assert.equal(o.minOut,43n*10n**BigInt(b.decimals));
  assert.equal(priceOf(o,a,b),"0.43");
 }
});
test("non-terminating prices round minimum receipts upward, including each split",()=>{
 for(const asset of assets){
  const scale=10n**BigInt(asset.decimals);
  for(const price of ["2.3","2.325581395348837209302325581395","0.00235","700.123456789123456789"]){
   const p=BigInt(price.replace(".","")),d=10n**BigInt(price.split(".")[1].length);
   const o=terms(USDT,asset,"200.000001",price);
   const enough=(part,out)=>part*scale*d<=out*p*1000000n;
   assert(enough(o.amountIn,o.minOut));assert(!enough(o.amountIn,o.minOut-1n));
   for(const part of [o.minFill,o.amountIn-o.minFill,o.amountIn]){
    assert(enough(part,ceil(o.minOut*part,o.amountIn)));
   }
  }
 }
 assert.equal(terms(USDT,LUC,"1","2.3").minOut,435n);
 assert.equal(unitPrice(5000n,0n,USDT,LUC),null);
});
test("buy trigger is a ceiling on USDT pool price, after service fee, price impact and token tax",async()=>{
 for(const a of assets){
  const o=terms(USDT,a,"23","2.3");
  const rin=24000n*1000000n,rout=10000n*10n**BigInt(a.decimals);
  const tax=(side,n)=>fixedTax(n,side==="buy"?200n:0n,"demo");
  const q=await quoteOrder(o,{rin,rout,spot:1/2.4},tax);
  assert(quoteView(q).includes("USDT / "+a.symbol));
  assert(quoteView(q).includes("触发池价 ≤"));
  for(const l of q.lots){
   assert(l.fee>0n && l.out<l.gross && !l.meets);
   assert(Number(l.trigger)<2.3 && Number(l.netPrice)>2.4);
   const scale=10n**BigInt(a.decimals);
   const reserve=ceil(rin*scale*10n**30n,1000000n*parseUnits(l.trigger,30));
   assert(reserve>rout);
   const gross=quote(l.credit,rin,reserve);
   assert(gross-gross*2n/100n>=l.required);
   const copied=terms(USDT,a,units(l.part,6),l.netPrice);
   assert.equal(copied.minOut,l.out);
  }
 }
});
test("existing raw USDT order and actual fill use the same units in stats and CSV",()=>{
 const o={...terms(USDT,WQKI,"200","2.3"),minOut:86n*10n**18n,sold:23000000n,received:10n*10n**18n,
  placed:{time:100},fills:[],remaining:177000000n,pending:177000000n,status:"partial",
  fee:230000n,reward:0n,platform:230000n,deadline:500};
 assert(netPrice(o).startsWith("2.3255813953"));
 assert.equal(executionPrice(o),"2.3");assert.equal(executionPrice(o,24000000n,10n**19n),"2.4");
 const csv=toCSV([o],111);
 assert(csv.includes('"86","2.3255813953'));assert(csv.includes('"最高买价","USDT / WQKI","2.3"'));
 assert.equal(o.minOut,86n*10n**18n);
});
test("a simulated split buy spends the USDT budget and never crosses its net maximum",async()=>{
 const d=new Desk(),a=USDT,b=WQKI;
 const o={...terms(a,b,"23","0.019"),maker:d.account};
 const start=await d.balance(a);
 const entry=await d.place(o,a,b,3600);
 assert.equal(await d.match(entry,"normal"),null);
 for(const mode of ["thin","full"]){
  const f=await d.match(entry,mode);
  assert(f && f.out*19n*10n**6n>=f.part*1000n*10n**18n);
 }
 assert.equal(start-await d.balance(a),23000000n);assert.equal(entry.remaining,0n);
 assert.equal(entry.fills.length,2);
 const zero=await quoteOrder({...o,remaining:o.amountIn},{rin:10n**30n,rout:1n,spot:1e-42},plain);
 assert.equal(zero.lots[0].netPrice,null);
});
