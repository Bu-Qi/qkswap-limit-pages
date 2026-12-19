import test from 'node:test';
import assert from 'node:assert/strict';
import {TOKENS,ZERO,buildTerms} from '../web/src/domain.js';
import {requireSettlement,acrossBooks} from '../web/src/books.js';
import {inputBreakdown,quoteLot,fixedTax} from '../web/src/pricing.js';
import {checkLucDebit} from '../web/src/tax.js';
const {USDT:u,WQKI:w,CCT:c,LUC:l}=TOKENS;
const custom={symbol:"USDT",address:"0x2111111111111111111111111111111111111111",decimals:6};
const user='0x2222222222222222222222222222222222222222';
for(const [x,q] of [[c,u],[c,w],[w,u],[l,u],[l,w],[custom,u],[custom,w]]){
 test('fee asset and input/output basis in both directions '+x.address.slice(-6)+' / '+q.symbol,async()=>{
  for(const [from,to] of [[x,q],[q,x]]){
   assert.equal(requireSettlement(from.address,to.address),q.address);
   const order={from,to,quoteFee:true,referrer:user,feeCarry:499n,amountIn:1000500n,minFill:500n,minOut:1n};
   const result=await quoteLot(order,{rin:10n**12n,rout:2n*10n**12n},order.amountIn,async(s,n)=>fixedTax(n));
   assert.equal(result.feeAsset.address,q.address);
   const base=from===q?order.amountIn:result.gross;
   assert.equal(result.fee,(base+499n)/100n-4n);
   assert.equal(result.reward,(base+499n)/500n);
   assert.equal(result.net,from===q?order.amountIn-result.fee:order.amountIn);
   assert.equal(result.out,from===q?result.gross:result.gross-result.fee);
  }
 });
}
test('reject two non-quotes, same tokens, zero address and copied symbols',()=>{
 for(const [a,b] of [[l,c],[custom,c],[c,custom],[u,u],[w,w],[{address:ZERO},u]])
  assert.throws(()=>requireSettlement(a.address,b.address));
});
test('a sale with 3-decimal LUC checks one gross transfer and applies the minimum to proceeds',async()=>{
 const o={...buildTerms({amount:'0.2',price:'1',from:l,to:u,maxParts:1,ref:user,outputFee:true}),from:l,to:u,quoteFee:true};
 assert.equal(inputBreakdown(o,200n).net,200n);
 const amounts=[];
 await checkLucDebit(o,async(a,b,c,n)=>{amounts.push(n);return [0n]});
 assert.deepEqual(amounts,[200n]);
 await assert.rejects(checkLucDebit(o,async()=>[1n]),/额外扣除/);
});
test('three books share funds with separate allowances and reject mixed block heights',()=>{
 const a={height:42n,owner:user,token:w.address,reserved:3n,balance:10n,allowance:4n};
 const b={...a,reserved:1n,allowance:7n},c={...a,reserved:2n};
 const r=acrossBooks(a,[b,c]);assert.equal(r.allowance,4n);assert.equal(r.free,4n);assert.equal(r.otherReserved,3n);
 assert.throws(()=>acrossBooks(a,[b,{...c,height:43n}]));
});
