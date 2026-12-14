// Run "node quote-fees/build.mjs" first. This script only uses read/simulation RPCs.
// No transaction is signed. Eight independent simulations start from the same parent.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { Interface, getCreateAddress, id, keccak256, toQuantity, getAddress, formatUnits } from "ethers";
import { TOKENS } from "../web/src/domain.js";

const read=p=>JSON.parse(readFileSync(p,"utf8"));
const v2=read("artifacts/QKSwapLimitOrders.json");
const next=read("artifacts/quote-fees/QKSwapQuoteFeeOrders.json");
const deployment=read("deployments/qki.json");
const url=process.env.QKI_READ_RPC || "https://rpc2.qkiscan.io";
const allowed=new Set(["eth_chainId","eth_call","eth_getBlockByNumber","eth_getCode",
  "eth_getTransactionCount","eth_getBalance","eth_simulateV1"]);
function batch(queries) {
  const body=queries.map(([method,...params],i)=>{
    assert(allowed.has(method));
    return {id:i+1,jsonrpc:"2.0",method,params};
  });
  const data=JSON.parse(execFileSync("curl",["--max-time","45","-fsS","-H","Content-Type: application/json",
    "--data-binary","@-","--url",url],{input:JSON.stringify(body),maxBuffer:12_000_000,encoding:"utf8"}));
  return body.map(q=>{
    const r=data.find(x=>x.id===q.id);
    assert(r && !r.error, q.method+" #"+q.id+" "+String(JSON.stringify(r?.error)).slice(0,250));
    return r.result;
  });
}
const maker="0x0000000000000000000000000000000038c0fee1";
const executor="0x0000000000000000000000000000000038c0fee2";
const treasury="0x0000000000000000000000000000000038c0fee3";
const ref="0x0000000000000000000000000000000038c0fee4";
const book=getCreateAddress({from:maker,nonce:0});
const W=TOKENS.WQKI.address, U=TOKENS.USDT.address, C=TOKENS.CCT.address;
const router="0x3c91FD5247B050A1536F24D012a17a618EEFbfCA";
const erc=new Interface([
  "function deposit() payable","function approve(address,uint256)","function balanceOf(address) view returns(uint256)",
  "function transfer_fee(address,uint256) view returns(uint256)","function power(address) view returns(uint256)",
  "function whitelist(address) view returns(bool)","function implementation() view returns(address)",
  "function swapExactTokensForTokensSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)",
  "event Transfer(address indexed from,address indexed to,uint256 amount)"
]);
const [network,parent]=batch([["eth_chainId"],["eth_getBlockByNumber", process.env.QKI_PARENT || "latest",false]]);
assert.equal(BigInt(network),20181205n);
const tag=parent.number;
const empty=[maker,executor,treasury,ref,book];
const [oldCode,...states]=batch([["eth_getCode",deployment.contractAddress,tag],...empty.flatMap(a=>[
  ["eth_getCode",a,tag],["eth_getTransactionCount",a,tag],["eth_getBalance",a,tag],
  ...[C,U,W].map(to=>["eth_call",{to,data:erc.encodeFunctionData("balanceOf",[a])},tag])
])]);
assert.equal(keccak256(oldCode),deployment.runtimeHash);
assert(states.every(v=>v==="0x"||BigInt(v)===0n),"temporary address is occupied");
const [bps,power,whitelisted,implementation]=batch([["transfer_fee",maker,10000],["power",maker],
  ["whitelist",maker],["implementation"]].map(([key,...args])=>["eth_call",{to:C,data:erc.encodeFunctionData(key,args)},tag]));
const deadline=Number(parent.timestamp)+3600;
const transfer=id("Transfer(address,address,uint256)");
const matches=(a,b)=>a.toLowerCase()===b.toLowerCase();
const repeat=process.env.QKI_REPEAT==="1";
const large=process.env.QKI_LARGE==="1";
assert(!(repeat && large),"separate repeat and large probes");
const prepare=(q,sell,modern)=>{
  const {abi,bytecode}=modern?next:v2;
  const api=new Interface(abi);
  const args=[deployment.factory,executor,treasury,...(modern?[C,U,W]:[])];
  const calls=[{from:maker,gas:toQuantity(4_000_000),data:bytecode+api.encodeDeploy(args).slice(2)}];
  const op=(from,to,i,k,args=[],value=0n)=>calls.push({from,to,gas:toQuantity(1_500_000),
    data:i.encodeFunctionData(k,args),value:toQuantity(value)})-1;
  const pay=(to,k,...args)=>op(maker,to,erc,k,args);
  const input=sell?C:q,output=sell?q:C;
  const n=sell?(large?10n**12n:10n**9n):q===U?10n**6n:10n**18n;
  const seedW=(large?150n:1n)*10n**18n;
  op(maker,W,erc,"deposit",[],seedW*2n);
  if (input!==W){
    pay(W,"approve",router,seedW);
    const path=large && q===W ? [W,U,C] : [W,input];
    pay(router,"swapExactTokensForTokensSupportingFeeOnTransferTokens",seedW,n,path,maker,deadline);
  }
  const rate=pay(C,"transfer_fee",maker,10000n);
  pay(input,"approve",book,repeat?2n*n:n);
  const order=[maker,input,output,ref,n,1,n,deadline,17];
  op(maker,book,api,"placeOrder",[order]);
  const fill=op(executor,book,api,"fillOrder",[order,n,n]);
  let second;
  if(repeat){
    const order2=[...order.slice(0,-1),18];
    op(maker,book,api,"placeOrder",[order2]);
    second=op(executor,book,api,"fillOrder",[order2,n,n]);
  }
  const inspect=(to,who)=>pay(to,"balanceOf",who);
  const ids=modern?[inspect(C,treasury),inspect(C,ref),inspect(q,treasury),inspect(q,ref),inspect(q,book)]:[];
  const claims=modern?[op(ref,book,api,"claim",[q]),op(treasury,book,api,"claim",[q])]:[];
  const balances=modern?[inspect(q,treasury),inspect(q,ref),inspect(q,book)]:[];
  const config={blockStateCalls:[{stateOverrides:{[maker]:{balance:toQuantity(seedW*3n)}},calls}],
    validation:false,traceTransfers:false,returnFullTransactions:false};
  function parse(blocks){
    const rows=blocks[0].calls;
    assert.equal(rows.length,calls.length);
    for(const [idx,r] of rows.entries())assert.equal(r.status,"0x1",
      "call "+idx+" "+q+" sell="+sell+" modern="+modern+" "+JSON.stringify(r.error??r.returnData).slice(0,180));
    const receipt=rows[fill];
    const logs=receipt.logs.filter(x=>x.topics[0]===transfer);
    const cct=logs.filter(l=>matches(l.address,C));
    const quote=logs.filter(l=>matches(l.address,q));
    const entry=receipt.logs.find(l=>matches(l.address,book)&&l.topics[0]===api.getEvent("OrderFilled").topicHash);
    const e=api.parseLog(entry).args;
    let totalFee=e.fee,totalReward=e.reward;
    if(repeat){
      const later=rows[second].logs.find(l=>matches(l.address,book)&&l.topics[0]===api.getEvent("OrderFilled").topicHash);
      const e2=api.parseLog(later).args;
      if(modern){
        assert.equal(e2.feeToken,q);
        assert.equal(e2.fee,e2.quoteBase/100n);
        assert.equal(e2.reward,e2.quoteBase/500n);
      }
      totalFee+=e2.fee;
      totalReward+=e2.reward;
    }
    const money=k=>BigInt(rows[k].returnData);
    if(modern){
      assert.equal(e.feeToken,q);
      assert.equal(e.quoteBase,sell?e.netOut+e.fee:n);
      assert.equal(e.fee,e.quoteBase/100n);
      assert.equal(e.reward,e.quoteBase/500n);
      assert.deepEqual(ids.map(money),[0n,0n,0n,0n,totalFee]);
      assert.deepEqual(balances.map(money),[totalFee-totalReward,totalReward,0n]);
      assert(claims.every(k=>rows[k].logs.filter(l=>matches(l.address,C)).length===0));
      for(const l of cct){
        const {to}=erc.parseLog(l).args;
        assert(![book,treasury,ref].some(a=>matches(a,to)));
      }
    }
    const feeAsset=modern?q:input;
    const fmt=(v,t)=>formatUnits(v,t===C?8:t===U?6:18);
    return {
      version:modern?"quote":"v2", CCT_transfer_events:cct.length,quote_transfer_events:quote.length,
      all_token_transfer_events:logs.length,fillGas:Number(receipt.gasUsed),
      makerNet:fmt(e.netOut,output), feeSymbol:feeAsset===C?"CCT":feeAsset===U?"USDT":"WQKI",
      nominalFee:fmt(e.fee,feeAsset),nominalReferral:fmt(e.reward,feeAsset),sellerTaxQueryBps:Number(money(rate)),
      ...(repeat?{secondFillGas:Number(rows[second].gasUsed)}:{}),
      ...(modern?{platformClaimed:fmt(totalFee-totalReward,q),inviterClaimed:fmt(totalReward,q),
        claimGas:claims.map(k=>Number(rows[k].gasUsed))}:{})
    };
  }
  return {query:["eth_simulateV1",config,tag],parse};
};
const scenarios=[];
for(const q of [U,W])for(const sell of (large?[true]:[true,false])){
  const ab=[false,true].map(v=>prepare(q,sell,v));
  const blocks=batch(ab.map(x=>x.query));
  const [previous,current]=ab.map(({parse},i)=>parse(blocks[i]));
  scenarios.push({quote:q===U?"USDT":"WQKI",direction:sell?(large?"sell 10000 CCT":"sell 10 CCT"):"buy CCT with 1 quote",previous,current});
}
const [after]=batch([["eth_getBlockByNumber",tag,false]]);
assert.equal(after.hash,parent.hash);
console.log(JSON.stringify({
  simulation:"Independent eth_simulateV1 runs with an empty test address, virtual QKI, real token and pool state. Count only Transfer events from the fill. No broadcasts.",
  fillsBeforeClaim:repeat?2:1, parent:Number(tag),parentHash:parent.hash,parentTime:new Date(Number(parent.timestamp)*1000).toISOString(),
  cctImplementation:getAddress("0x"+implementation.slice(-40)),sender:maker,power:String(BigInt(power)),
  whitelisted:!!BigInt(whitelisted),parentTaxBps:Number(BigInt(bps)),scenarios
},null,2));
