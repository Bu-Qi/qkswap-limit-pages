import test from "node:test";
import assert from "node:assert/strict";
import { Interface } from "ethers";
import { TOKENS,ZERO } from "../web/src/domain.js";
import { cctFeeToken,sharedFunding } from "../web/src/books.js";
import { fixedTax,quoteOrder,quoteFee } from "../web/src/pricing.js";
import { quoteRelease } from "../scripts/pin-quote-fees.mjs";
const {CCT,USDT,WQKI,LUC}=TOKENS;
const ref="0x1000000000000000000000000000000000000000";
test("only CCT/USDT and CCT/WQKI route to the new book, in both directions",()=>{
 for(const t of [USDT,WQKI]){
  assert.equal(cctFeeToken(CCT.address,t.address),t.address);
  assert.equal(cctFeeToken(t.address,CCT.address),t.address);
 }
 assert.equal(cctFeeToken(CCT.address,LUC.address),null);
 assert.equal(cctFeeToken(USDT.address,WQKI.address),null);
});
test("use one pinned balance and independent allowances for both order books",()=>{
 const f={height:4n,owner:ref,token:CCT.address,balance:150n,reserved:70n,allowance:95n};
 const other={...f,reserved:50n,allowance:2n};
 assert.deepEqual(sharedFunding(f,other),{...f,walletBalance:150n,balance:100n,free:30n,otherReserved:50n});
 assert.throws(()=>sharedFunding(f,{...other,height:5n}));
 assert.equal(sharedFunding(f,{...other,reserved:300n}).free,0n);
});
test("CCT sell charges only from pool quote output while buy keeps fee inside the input budget",async()=>{
 const m={rin:90000000000n,rout:190000000000n}, tax=async(side,n)=>fixedTax(n,side==="sell"?200n:0n);
 const order={amountIn:1_000_000n,minFill:1_000_000n,minOut:1n,referrer:ref,quoteFee:true,from:CCT,to:USDT};
 const out=(await quoteOrder(order,m,tax)).lots[0];
 assert.equal(out.credit,980_000n);assert.equal(out.feeAsset,USDT);
 assert.equal(out.fee,out.gross/100n);assert.equal(out.reward,out.gross/500n);
 assert.equal(out.out,out.gross-out.fee);assert.equal(out.trigger,null);
 const buy=(await quoteOrder({...order,from:USDT,to:CCT},m,async(_,n)=>fixedTax(n))).lots[0];
 assert.equal(buy.credit,990_000n);assert.equal(buy.fee,10_000n);assert.equal(buy.feeAsset,USDT);
 assert.equal(quoteFee(149n,ZERO,99n).fee,2n);
 assert.equal(quoteFee(499n,ref).valid,false);
});
test("release pins new runtime and distinct fill-event schema, plus claim read and write",()=>{
 const {config,abi}=quoteRelease();
 assert.equal(config.deploymentBlock,38375263);
 assert.match(config.runtimeHash,/^0x[a-f0-9]{64}$/);
 const i=new Interface(abi);
 assert.equal(i.getEvent("OrderFilled").inputs[1].name,"feeToken");
 assert.equal(i.getFunction("claimable").stateMutability,"view");
 assert.equal(i.getFunction("claim").inputs[0].type,"address");
});
