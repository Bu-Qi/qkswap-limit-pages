import test from "node:test";
import assert from "node:assert/strict";
import {TOKENS,buildTerms,units,quote,fees} from "../web/src/domain.js";
import {fixedTax,grossNeeded,lotSizes,manualTax,parseTax,quoteOrder,requiredReserve} from "../web/src/pricing.js";
import {checkLucDebit,liveTax} from "../web/src/tax.js";
import {quoteView} from "../web/src/quote-view.js";
import {Desk} from "../web/src/demo.js";

const {WQKI,USDT,CCT,LUC}=TOKENS;
const maker="0x2222222222222222222222222222222222222222";
const pair="0x10985Efd0765636fc9B40185e721E9BBc1275C3D";
const order=(from=WQKI,to=USDT,amount="20",price="2.388",maxParts=5,ref="")=>({
 ...buildTerms({amount,price,from,to,maxParts,ref,maker}),from,to
});
const m={rin:17847515293068427495044n,rout:43090021356n,pair,spot:2.4143428734158414};
const never=()=>assert.fail("no external reads expected");

test("WQKI/USDT at block 38365912, the spot crossed 2.388 but both net outputs missed",async()=>{
 const o=order(),q=await quoteOrder(o,m,liveTax(o,m,never));
 const [full,small]=q.lots;
 assert.equal(full.out,47607919n);assert.equal(full.required,47760000n);
 assert.equal(small.out,9530007n);assert.equal(small.required-small.out,21993n);
 assert.equal(small.netPrice,"2.38250175");assert.equal(full.netPrice,"2.38039595");
 assert(!small.meets&&!full.meets);
 assert(Number(small.trigger)>2.419914 && Number(small.trigger)<2.419915);
 assert(Number(full.trigger)>2.422055 && Number(full.trigger)<2.422056);
 assert(quoteView(q).includes("最小单还差 0.021993 USDT"));
 assert.equal(buildTerms({from:WQKI,to:USDT,price:full.netPrice,amount:"20",maxParts:5}).minOut,full.out);
});
test("required reserve inverts integer rounding with taxed outputs and six-decimal targets",()=>{
 for(const bps of [0n,1n,1234n,5000n,8504n,9999n]){
  for(const target of [1n,9n,12345n,500000000000000000000n]){
   const got=gross=>gross-fixedTax(gross,bps).cost;
   const n=grossNeeded(target,bps);
   assert.equal(got(n),target);assert(got(n-1n)<target);
   const r=requiredReserve(target,12345678n,50000000000n,bps);
   assert(got(quote(12345678n,50000000000n,r))>=target);
   assert(got(quote(12345678n,50000000000n,r-1n))<target);
  }
 }
});
test("remaining size, cumulative fees, ceil and forbidden dust tail",async()=>{
 const o=order(USDT,WQKI,"0.010003","0.000000000001234567",5);
 o.remaining=o.minFill*2n-1n;
 assert.deepEqual(lotSizes(o),[o.remaining]);
 const q=await quoteOrder(o,m,liveTax(o,m,never));
 assert.equal(q.lots[0].fee,o.amountIn/100n-(o.amountIn-o.remaining)/100n);
 assert.equal(q.lots[0].required,(o.minOut*o.remaining+o.amountIn-1n)/o.amountIn);
 o.remaining++;assert.deepEqual(lotSizes(o),[o.remaining,o.minFill]);
});
test("user-entered two-sided taxes, no implicit zero or trust by token symbol",async()=>{
 const o=order({...WQKI,address:maker,symbol:"CCT"},{...USDT,address:pair});
 const q=await quoteOrder(o,m,liveTax(o,m,never));
 assert(q.unknown);assert.equal(q.lots[0].out,undefined);
 assert.equal(parseTax("0"),0n);assert.equal(parseTax("2.65"),265n);
 for(const rate of ["1e3","-1","1.234","100","5..3"])assert.throws(()=>manualTax(10000n,rate));
 const both=await quoteOrder(o,m,liveTax(o,m,never,{sell:"2",buy:"3.75"}));
 const l=both.lots[0];assert(both.manual);
 assert.equal(l.credit,19404000000000000000n);
 const gross=quote(l.credit,m.rin,m.rout);
 assert.equal(l.out,gross-gross*375n/10000n);
 assert(l.trigger && Number(l.trigger)>2.5);
});

function cctRead(bps,changes={},calls=[]){
 return async (address,method,...args)=>{
  assert.equal(address,CCT.address);
  calls.push([method,...args]);
  const map={implementation:"0xffD054cA830E594A2BDdb06C1f17a821a9dc32F4",
   whitelist:false,power:0n,zeroPowerFeePair:pair,feeSettlementEnabled:true,
   feeSettlementThreshold:100000000000n,previewSellFeeReserves:[665826695194n,55457716n],...changes};
  if(method==="transfer_fee")return [args[1]*bps/10000n];
  if(!(method in map))throw Error("unexpected read");
  return Array.isArray(map[method])?map[method]:[map[method]];
 };
}
const cu={pair,rin:665826695194755n,rout:111332396467n,spot:.01672};
test("CCT sell uses maker and post-service amount, dynamic price-linked tax has no fixed trigger",async()=>{
 const o=order(CCT,USDT,"100","0.0025"),calls=[];
 const q=await quoteOrder(o,cu,liveTax(o,cu,cctRead(8504n,{},calls)));
 assert(q.linked);assert(q.dynamic);assert.equal(q.lots[0].trigger,null);
 assert.equal(q.lots[0].input.cost,8418960000n);assert.equal(q.lots[0].credit,1481040000n);
 assert(calls.some(([fn,address,n])=>fn==="transfer_fee"&&address===maker&&n===9900000000n));
 assert(!calls.some(([fn])=>fn==="previewSellFeeReserves"));
 const naked=await quoteOrder({...o,maker:null},cu,liveTax({...o,maker:null},cu,never));
 assert(naked.unavailable);assert(!naked.lots[0].netPrice);
});
test("CCT settlement adjusts both reserves, large prior fee transfers suppress unreliable previews",async()=>{
 const o=order(CCT,USDT,"10000","0.0025"),calls=[];
 const q=await quoteOrder(o,cu,liveTax(o,cu,cctRead(8504n,{},calls)));
 const lot=q.lots[0];
 assert(q.settling);assert.equal(lot.trigger,null);
 assert.equal(lot.out,quote(lot.credit,cu.rin+665826695194n,cu.rout-55457716n));
 assert(calls.some(([fn,who,where,n])=>fn==="previewSellFeeReserves"&&who===maker&&where===pair&&n===990000000000n));
 const big=order(CCT,USDT,"1000000","0.001",1);
 const failed=await quoteOrder(big,cu,liveTax(big,cu,cctRead(8504n)));
 assert(failed.unavailable);assert.equal(failed.lots[0].out,undefined);
});
test("CCT output reads transferring pool and handles exemptions, read failures and upgrades",async()=>{
 const o=order(USDT,CCT,"20","0.02"),pool={...cu,rin:cu.rout,rout:cu.rin},calls=[];
 const q=await quoteOrder(o,pool,liveTax(o,pool,cctRead(0n,{whitelist:true},calls)));
 assert(calls.filter(([fn])=>fn==="transfer_fee").every(([,who])=>who===pair));
 assert(q.lots[0].trigger);assert.equal(q.lots[0].out,q.lots[0].gross);
 const tax=await quoteOrder(o,pool,liveTax(o,pool,cctRead(3000n,{power:10n})));
 assert.equal(tax.lots[0].out,q.lots[0].gross-q.lots[0].gross*3n/10n);
 for(const read of [cctRead(0n,{implementation:maker}),async()=>{throw Error("offline")}]){
  const x=await quoteOrder(o,pool,liveTax(o,pool,read));assert(x.unavailable);assert.equal(x.lots[0].out,undefined);
 }
});
test("LUC extra debit includes separate transfers, never deducted as a received-token tax",async()=>{
 const o=order(LUC,USDT,"100","0.01",5,"0x1111111111111111111111111111111111111111");
 const read=async(a,fn,s,n)=>{assert.equal(a,LUC.address);assert.equal(s,maker);return [n/10n]};
 const q=await quoteOrder(o,m,liveTax(o,m,read));
 assert(q.extra);assert.equal(q.lots[0].input.extra,10000n);
 assert.equal(q.lots[0].netPrice,undefined);await assert.rejects(checkLucDebit(o,read),/额外/);
 await checkLucDebit(o,async()=>[0n]);
 const b=order(USDT,LUC,"100","0.05");
 const buy=await quoteOrder(b,cu,liveTax(b,cu,async(a,fn,s,n)=>{assert.equal(s,pair);return [n/10n]}));
 assert(buy.extra);assert.equal(buy.lots[0].trigger,undefined);
});
test("demo uses the same net accounting for sell tax, buy tax, partial and complete fills",async()=>{
 for(const o of [order(CCT,USDT,"1000","0.008"),order(USDT,CCT,"25","0.006666667")]){
  const d=new Desk(),{from:a,to:b}=o;
  const x=await d.place(o,a,b,3600);
  const p=await d.preview(x,await d.market(a,b));
  const lot=p.lots[0];
  if(a===CCT)assert.equal(lot.credit,fees(o,o.amountIn).net*95n/100n);
  else assert.equal(lot.out,lot.gross-lot.gross*2n/100n);
  const start=await d.balance(b);
  assert(await d.match(x,"thin"));assert(x.remaining>=x.minFill);
  assert(await d.match(x,"full"));assert.equal(x.remaining,0n);assert.equal(await d.balance(b),start+x.received);
 }
});
