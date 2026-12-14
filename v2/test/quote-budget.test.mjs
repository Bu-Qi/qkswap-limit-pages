import {test} from "node:test";
import assert from "node:assert/strict";
import {Interface,ZeroAddress} from "ethers";
import {readFileSync} from "node:fs";
import {budgetFor,previewPart} from "../quote-fees/budget.mjs";

const load=n=>JSON.parse(readFileSync("quote-fees/samples/"+n+".json","utf8"));
const funds={spentWei:0n,reservedWei:0n,nativeWei:6n*10n**18n};
const abi=new Interface([
  "function fillOrder((address maker,address tokenIn,address tokenOut,address referrer,uint128 amountIn,uint128 minOut,uint128 minFill,uint48 deadline,uint128 salt) o,uint128 part,uint128 remaining) returns (uint256 netOut)"
]);
const order={maker:ZeroAddress,tokenIn:ZeroAddress,tokenOut:ZeroAddress,referrer:ZeroAddress,
 amountIn:10000n,minOut:1000n,minFill:1000n,deadline:1000n,salt:1n};
function params({changed=false,failed=false,offline=false}={}){
  let checks=0;
  const rpc={send:async(method,[req,tag])=>{
    if(method==="eth_chainId")return "0x133f0d5";
    if(method==="eth_getBlockByNumber")return {hash:changed&&++checks===2?"next":"fixed"};
    assert.equal(tag,"0x2");
    const [,size,rem]=abi.decodeFunctionData("fillOrder",req.data);
    assert.equal(rem,10000n);
    assert.equal(BigInt(req.gasPrice),400000000000n);
    assert.equal(BigInt(req.gas),625000n);
    if(offline)throw Error("unavailable");
    if(failed)throw Error("execution reverted");
    if(method==="eth_call")return abi.encodeFunctionResult("fillOrder",[size]);
    assert.equal(method,"eth_estimateGas");
    return size>5000n?"0x88940":"0x493e0";
  }};
  return {rpc,abi,order,block:{number:2,hash:"fixed"},address:ZeroAddress,executor:ZeroAddress,
    remaining:10000n,available:10000n,budget:funds};
}

test("quote budget exact cap, one more gas unit, day reservation and balance",()=>{
  assert.equal(budgetFor(520833n,funds).maxWei,250000000000000000n);
  assert.equal(budgetFor(520834n,funds).reason,"fill-cap");
  const cap=4750000000000000000n;
  assert.equal(budgetFor(520833n,{...funds,spentWei:cap}).reason,null);
  assert.equal(budgetFor(520833n,{...funds,spentWei:cap,reservedWei:1n}).reason,"day-cap");
  assert.equal(budgetFor(100000n,{...funds,nativeWei:10n}).reason,"gas-balance");
  assert.throws(()=>budgetFor(10n,{}));
  assert.throws(()=>budgetFor(0n,funds));
});

test("snapshot stress budgets and Transfer receipt counts for CCT in both directions",()=>{
  for (const x of load("single").scenarios){
    const sell=x.direction.startsWith("sell");
    assert.equal(x.current.feeSymbol,x.quote);
    assert.equal(budgetFor(BigInt(x.current.fillGas),funds).reason,null);
    assert.deepEqual([x.previous.CCT_transfer_events,x.current.CCT_transfer_events],sell?[6,2]:[1,1]);
    assert.deepEqual([x.previous.all_token_transfer_events,x.current.all_token_transfer_events],sell?[7,4]:[4,3]);
  }
  for (const x of load("large").scenarios){
    assert.equal(budgetFor(BigInt(x.current.fillGas),funds).reason,"fill-cap");
    assert.deepEqual([x.previous.CCT_transfer_events,x.current.CCT_transfer_events],[8,4]);
    assert.deepEqual([x.previous.all_token_transfer_events,x.current.all_token_transfer_events],[14,11]);
  }
});

test("reject costly whole order, check split and leave permitted remainder without sending",async()=>{
  const p=params();
  const {selected,attempts}=await previewPart(p);
  assert.equal(attempts[0].reason,"fill-cap");
  assert.equal(selected.size,5000n);
  assert.equal(selected.gasLimit,360000n);
  assert.equal(selected.received,5000n);
  assert.equal((await previewPart({...p,available:2400n})).selected.size,2400n);
  assert.equal((await previewPart({...p,order:{...order,minFill:10000n}})).selected,null);
  assert.equal((await previewPart({...p,budget:{...funds,spentWei:5n*10n**18n}})).selected,null);
});

test("no candidate on revert, reject missing RPC or changed block",async()=>{
  assert.equal((await previewPart(params({failed:true}))).selected,null);
  await assert.rejects(previewPart(params({changed:true})),/block changed/);
  await assert.rejects(previewPart(params({offline:true})),/unavailable/);
});
