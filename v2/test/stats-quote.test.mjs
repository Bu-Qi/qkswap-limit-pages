import {test,before} from "node:test";
import assert from "node:assert/strict";
import {Interface,keccak256,toBeHex,toQuantity} from "ethers";
import {quoteRelease} from "../scripts/pin-quote-fees.mjs";
import {CHAIN_ID,TOKENS} from "../web/src/domain.js";
import {project,totals,toCSV} from "../web/src/stats-data.js";
import {SnapshotReader} from "../web/src/stats-chain.js";

const {CCT,USDT,WQKI}=TOKENS;
const id=n=>toBeHex(n,32), addr=n=>toBeHex(n,20), code="0x123456";
const head=12, base={maker:addr(4),referrer:addr(5),deadline:2000n};
const order=(a,z,amount,out,salt)=>({...base,tokenIn:a.address,tokenOut:z.address,amountIn:amount,
 minOut:out,minFill:amount/2n,salt:BigInt(salt)});
const sell=order(CCT,USDT,1_000_000_000n,3_000_000n,1),buy=order(WQKI,CCT,10n**18n,600000000n,2);
const block=n=>({number:toQuantity(n),hash:id(n),timestamp:toQuantity(1000+n)});
let api,abi;
before(()=>{abi=quoteRelease().abi;api=new Interface(abi)});
const book={contractAddress:addr(9),executor:addr(7),deploymentBlock:10,runtimeHash:keccak256(code),quoteFee:true};
function log(n,index,event,args){
 return {...api.encodeEventLog(api.getEvent(event),args),address:book.contractAddress,blockNumber:toQuantity(n),blockHash:id(n),transactionHash:id(100+index),logIndex:toQuantity(index)};
}
test("new CCT stats read actual event ABI, keep partially filled orders and attribute fees to USDT or WQKI",async()=>{
 const rows=[
  log(10,0,"OrderPlaced",[id(1),sell.maker,sell.referrer,sell]),
  log(11,1,"OrderPlaced",[id(2),buy.maker,buy.referrer,buy]),
  log(11,2,"OrderFilled",[id(1),USDT.address,sell.amountIn/2n,sell.amountIn/2n,1_750_000n,1_770_000n,17_700n,3_540n]),
  log(12,3,"OrderFilled",[id(2),WQKI.address,buy.amountIn,0n,650_000_000n,buy.amountIn,10n**16n,2n*10n**15n])
 ];
 const topic=new Set(["OrderPlaced","OrderFilled","OrderCancelled"].map(e=>api.getEvent(e).topicHash));
 const requests=[];
 const rpc=async list=>list.map(([m,args,tag])=>{
  requests.push(m);
  if(m==="eth_chainId")return {result:toQuantity(CHAIN_ID)};
  if(m==="eth_getCode")return {result:code};
  if(m==="eth_getBlockByNumber")return {result:block(args==="latest"?head:Number(args))};
  if(m==="eth_getLogs"){
   assert.deepEqual(new Set(args.topics[0]),topic);
   assert(!args.topics[0].includes(api.getEvent("Claimed").topicHash));
   return {result:rows};
  }
  assert.equal(m,"eth_call");assert.equal(tag,toQuantity(head));
  if(args.to===book.contractAddress&&!args.from){
   const [eventId]=api.decodeFunctionData("state",args.data);
   return {result:id(eventId===id(1)?sell.amountIn/2n+2n:1n)};
  }
  if(args.from){
   assert.equal(args.to,book.contractAddress);assert.equal(args.from,book.executor);
   assert.equal(args.gas,toQuantity(1250000));
   return {result:id(2_000_000)};
  }
  return {result:id(10n**19n)};
 });
 const reader=new SnapshotReader(book,abi,rpc);
 const s=await reader.sync();
 assert.deepEqual(s.orders.map(o=>[o.status,o.feeAsset.symbol,o.fee]),[["filled","WQKI",10n**16n],["partial","USDT",17_700n]]);
 const assets=new Map(totals(s.orders).tokens.map(a=>[a.t.symbol,a]));
 assert.equal(assets.get("CCT").fee,0n);assert.equal(assets.get("USDT").reward,3_540n);assert.equal(assets.get("WQKI").platform,8n*10n**15n);
 const csv=toCSV(s.orders,s.head);assert.match(csv,/"费用币种","订单合约"/);
 assert.ok(csv.includes('"0.0177","0.01416","0.00354"'));
 assert.ok(csv.includes('"USDT","'+book.contractAddress+'"'));
 assert.match((await reader.diagnose(s.orders[1],s))[0],/实收 2 USDT/);
});
test("mismatched quote fee asset and unsupported orders are not counted",()=>{
 const e={kind:"OrderPlaced",id:id(1),block:1,index:0,order:sell};
 const f={kind:"OrderFilled",id:id(1),block:2,index:0,part:sell.amountIn,remaining:0n,fee:1n,reward:0n,netOut:10n,feeToken:WQKI.address};
 assert.throws(()=>project([e,f],1000,true),/费用币种/);
 assert.throws(()=>project([{...e,order:{...sell,tokenOut:addr(3)}}],1000,true),/交易对/);
});
