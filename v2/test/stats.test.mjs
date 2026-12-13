import {test} from "node:test";
import assert from "node:assert/strict";
import {keccak256,toBeHex,toQuantity} from "ethers";
import {artifact,orderInterface as api} from "../lib/protocol.mjs";
import {CHAIN_ID,TOKENS,ZERO} from "../web/src/domain.js";
import {project,assertState,totals,fundingGroups,issue,selectOrders,toCSV,pairKey,fmtTime} from "../web/src/stats-data.js";
import {SnapshotReader,rpcBatch} from "../web/src/stats-chain.js";

const {LUC,USDT,WQKI}=TOKENS;
const hex=n=>toBeHex(n,32);
const maker=toBeHex(1,20),referrer=toBeHex(2,20);
const order={maker,referrer,tokenIn:LUC.address,tokenOut:USDT.address,amountIn:1000n,
 minOut:2000000n,minFill:500n,deadline:1000n,salt:1n};
const entry=(kind,id,index,extra)=>({kind,id:hex(id),hash:hex(index+100),block:5,time:900,index,...extra});
const place=(id,changes={})=>entry("OrderPlaced",id,id,{order:{...order,salt:BigInt(id),...changes}});
const fill=(id,index,remaining)=>entry("OrderFilled",id,index,{part:500n,remaining,netOut:1010000n,fee:5n,reward:1n});
const cancel=(id,index,remaining)=>entry("OrderCancelled",id,index,{remaining});
const feed=[place(1),place(2),place(3),place(4,{deadline:950n}),place(5,{maker:referrer,referrer:ZERO,tokenOut:WQKI.address}),
 fill(1,6,500n),fill(2,7,500n),fill(3,8,500n),fill(4,9,500n),fill(1,10,0n),cancel(2,11,500n)];
const attach=orders=>orders.map(o=>({...o,from:LUC,to:o.tokenOut===USDT.address?USDT:WQKI}));
test("historical orders and fills stay distinct, closed remainders never increase the open book",()=>{
 const orders=attach(project([feed[8],...feed].reverse(),1000));
 assert.deepEqual(orders.map(x=>x.status),["waiting","expired","partial","cancelled","filled"]);
 const s=totals(orders);
 assert.deepEqual(s.counts,{all:5,open:2,waiting:1,partial:1,filled:1,cancelled:1,expired:1});
 assert.equal(s.fills,5);assert.equal(s.makers,2);assert.equal(s.pairs.length,2);
 const [a,b,c]=s.tokens;
 assert.deepEqual([a.pending,a.sold,a.fee,a.platform,a.reward],[1500n,2500n,25n,20n,5n]);
 assert.equal(b.received,0n);assert.equal(c.received,5050000n);
 assert.equal(orders[1].remaining,500n);assert.equal(orders[1].pending,0n);
 assert.equal(orders[3].received,1010000n);assert.equal(orders[3].pending,0n);
 assert.equal(project(feed,1001).filter(o=>o.active).length,0);
 assert.deepEqual(totals([]).tokens,[]);
});
test("logs must agree with their order, remaining balance and contract terminal state",()=>{
 const orders=project(feed,1000);
 [1002n,502n,502n,2n,1n].forEach((state,i)=>assertState(orders[i],state));
 assert.throws(()=>assertState(orders[0],1n));
 assert.throws(()=>project([feed[0],fill(1,6,0n)],1000));
 assert.throws(()=>project([feed[5]],1000));
 assert.throws(()=>project([...feed,fill(2,12,0n)],1000));
 assert.throws(()=>project([...feed,{...feed[5],hash:hex(888)}],1000));
 assert.match(fmtTime(2**48-1),/远期/);
 assert.equal(fmtTime(0),"1970-01-01 08:00:00");
});
test("aggregate allowance is checked across buy tokens before filtering",()=>{
 const orders=attach(project([...feed,entry("OrderPlaced",6,12,{order:{...order,tokenOut:WQKI.address,salt:6n}})],1000));
 const groups=fundingGroups(orders);
 assert.equal(groups.size,2);
 const g=groups.get(maker+"/"+LUC.address);
 assert.equal(g.count,2);assert.equal(g.needed,1500n);
 assert.equal(issue(g),"未核实");g.balance=1400n;g.allowance=1100n;
 assert.equal(issue(g),"余额、授权不足");g.balance=1600n;assert.equal(issue(g),"授权不足");
 for(const o of orders)o.funding=o.maker===maker?g:{balance:1000n,allowance:1000n,needed:1000n};
 assert.equal(selectOrders(orders,{risk:true}).length,2);
 assert.equal(selectOrders(orders,{risk:true,pair:pairKey(orders[0])}).length,1);
 g.allowance=1500n;assert.equal(selectOrders(orders,{risk:true}).length,0);
});
test("search includes execution hashes, CSV only contains selected orders and escapes formulas",()=>{
 const orders=attach(project(feed,1000));
 const filtered=selectOrders(orders,{search:hex(110).toUpperCase()});
 assert.equal(filtered.length,1);assert.equal(filtered[0].fills.length,2);
 assert.equal(selectOrders(orders,{key:"open",search:"usdt"}).length,1);
 assert.equal(selectOrders(orders,{sort:"due"})[0].status,"expired");
 filtered[0].from={...LUC,symbol:"=1+1"};
 const csv=toCSV(filtered,5);
 assert.equal(csv.split("\r\n").length,2);
 assert.ok(csv.includes("\"'=1+1\""));assert.ok(csv.includes('"2.02","2"'));
 assert.ok(!csv.includes(hex(111)));
});

const manifest={contractAddress:toBeHex(3,20),deploymentBlock:5,executor:toBeHex(4,20),runtimeHash:keccak256("0x1234")};
function fake(){
 const db={height:5,branch:0,placed:true,state:1002n,queries:[]};
 const block=n=>({number:toQuantity(n),hash:hex(n+db.branch),timestamp:toQuantity(945+n)});
 const rpc=async requests=>requests.map(([method,x,tag])=>{
  db.queries.push([method,x,tag]);
  if(method==="eth_chainId")return {result:toQuantity(CHAIN_ID)};
  if(method==="eth_getCode")return {result:"0x1234"};
  if(method==="eth_getBlockByNumber")return {result:block(x==="latest"?db.height:Number(x))};
  if(method==="eth_getLogs")return {result:!db.placed||Number(x.fromBlock)>5?[]:[{
   ...api.encodeEventLog(api.getEvent("OrderPlaced"),[hex(1),maker,referrer,order]),
   address:manifest.contractAddress,blockNumber:"0x5",blockHash:block(5).hash,
   transactionHash:hex(123),logIndex:"0x0"
  }]};
  assert.equal(method,"eth_call");assert.equal(tag,toQuantity(db.height));
  if(x.from){
   assert.equal(x.from,manifest.executor);assert.equal(x.to,manifest.contractAddress);
   const [,part,rem]=api.decodeFunctionData("fillOrder",x.data);
   assert.equal(rem,1000n);
   return part===1000n?{error:{data:api.encodeErrorResult("BelowLimit")}}:{result:hex(1010000)};
  }
  return {result:hex(x.to===manifest.contractAddress?db.state:1500n)};
 });
 return {db,reader:new SnapshotReader(manifest,artifact.abi,rpc)};
}
test("read-only diagnostics stay on the displayed block, without a wallet",async()=>{
 const {db,reader}=fake(),s=await reader.sync();
 assert.equal(s.orders[0].placed.time,950);
 assert.equal(issue(s.orders[0].funding),"充足");
 assert.deepEqual(await reader.diagnose(s.orders[0],s),["实收低于限价","试算通过，实收 1.01 USDT"]);
 assert.equal(await reader.sync(),s);
 assert.equal(db.queries.filter(([method])=>method==="eth_getLogs").length,1);
});
test("incremental sync handles expiry, peer lag, mismatched state and a replacement chain",async()=>{
 const {db,reader}=fake();
 const first=await reader.sync();db.height=6;db.state=1n;
 await assert.rejects(reader.sync(),/状态与事件/);
 assert.equal(first.orders[0].remaining,1000n);
 db.state=1002n;await reader.sync();
 db.height=56;const next=await reader.sync();assert.equal(next.orders[0].status,"expired");
 db.height=54;await assert.rejects(reader.sync(),/高度/);
 db.height=56;db.branch=100;db.placed=false;assert.equal((await reader.sync()).orders.length,0);
 const ranges=db.queries.filter(([m])=>m==="eth_getLogs").map(([,q])=>Number(q.fromBlock));
 assert.deepEqual(ranges,[5,6,5,7,5]);
});
test("RPC is restricted to reads, respects ID ordering and rejects incomplete batches",async t=>{
 let sent=0;
 t.mock.method(globalThis,"fetch",async(url,opts)=>{
  const batch=JSON.parse(opts.body);sent++;
  return {ok:true,json:async()=>batch.filter(r=>r.method!=="eth_call").map(q=>({id:q.id,result:q.method})).reverse()};
 });
 await assert.rejects(rpcBatch([["eth_sendTransaction",{}]]),/只读/);
 assert.equal(sent,0);
 const q=await rpcBatch([["eth_chainId"],["eth_getLogs",{}]]);
 assert.deepEqual(q.map(v=>v.result),["eth_chainId","eth_getLogs"]);
 await assert.rejects(rpcBatch([["eth_call",{}]]),/漏回/);
});
