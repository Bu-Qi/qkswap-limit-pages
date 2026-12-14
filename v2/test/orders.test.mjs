import {after,before,beforeEach,test} from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {BrowserProvider, ContractFactory, Wallet, ZeroAddress, keccak256, parseEther} from "ethers";
import ganache from "ganache";
import {compile,compiledContract} from "../compile.mjs";
import {artifact,runtimeHash,orderInterface as abi,gasFor} from "../lib/protocol.mjs";
import {dayCN,findPart,OrderWatcher} from "../lib/order-watcher.mjs";
const tx=async p=>(await p).wait();
const reserve=1_000_000n;
const base=10_000n;
let compiled,chain,rpc,admin,maker,keeper,inviter,platform,orders,pair,tokenIn,tokenOut,factory,block,tmp,zeroState;
let salt=10, clock, cfg, keeperWallet;
function terms(changes={}) {
 return {maker:maker.address,tokenIn:tokenIn.target,tokenOut:tokenOut.target,
 referrer:inviter.address,amountIn:base,minOut:9000n,minFill:1000n,
 deadline:clock+1800,salt:++salt,...changes};
}
async function deploy(name,...args){
 const {abi,bytecode}=name==="orders"?artifact:compiledContract(compiled,"Fixtures.sol",name);
 const a=await new ContractFactory(abi,bytecode,admin).deploy(...args);
 await a.waitForDeployment();return a;
}
async function setup(taxIn=0,taxOut=0,reverse=false){
 tokenIn=await deploy("TestToken",taxIn);tokenOut=await deploy("TestToken",taxOut);
 const pairArgs=[tokenIn.target,tokenOut.target];pair=await deploy("TestPair",...(reverse?pairArgs.reverse():pairArgs));
 factory=await deploy("TestFactory");
 await tx(factory.setPair(tokenIn.target,tokenOut.target,pair.target));
 orders=await deploy("orders",factory.target,keeper.address,platform.address);
 block=(await orders.deploymentTransaction().wait()).blockNumber;
 await tx(tokenIn.mint(pair.target,reserve)); await tx(tokenOut.mint(pair.target,reserve));
 await tx(pair.sync());await tx(tokenIn.mint(maker.address,100_000n));await approve(base);
}
const approve=v=>tx(tokenIn.connect(maker).approve(orders.target,v));
const fill=(o,part=base,rem=base)=>tx(orders.connect(keeper).fillOrder(o,part,rem));
const trial=(o,part=base,rem=base)=>orders.connect(keeper).fillOrder.staticCall(o,part,rem);
const event=(r,name)=>r.logs.filter(l=>l.address===orders.target).map(l=>abi.parseLog(l)).find(l=>l.name===name).args;
async function place(o) {
 const p=await tx(orders.connect(maker).placeOrder(o));
 return {id:event(p,"OrderPlaced").id,gas:p.gasUsed};
}
before(async()=>{
 compiled=compile({"Fixtures.sol":readFileSync("test/Fixtures.sol","utf8")});
 chain=ganache.provider({chain:{chainId:20181205,hardfork:"istanbul"},logging:{quiet:true},wallet:{defaultBalance:1000}});
 rpc=new BrowserProvider(chain,undefined,{cacheTimeout:-1});rpc.pollingInterval=20;
 [admin,maker,keeper,inviter,platform]=await Promise.all([0,1,2,3,4].map(i=>rpc.getSigner(i)));
 keeperWallet=new Wallet(chain.getInitialAccounts()[keeper.address.toLowerCase()].secretKey);
 tmp=mkdtempSync(join(tmpdir(),"qkswap-limit-"));
 clock=(await rpc.getBlock("latest")).timestamp;
 await setup();
 zeroState={tokenIn,tokenOut,orders,factory,pair,block,stamp:await rpc.send("evm_snapshot",[])};
});
after(async()=>{await chain?.disconnect();if(tmp)rmSync(tmp,{recursive:true,force:true});});
beforeEach(async()=>{
 await rpc.send("evm_revert",[zeroState.stamp]);zeroState.stamp=await rpc.send("evm_snapshot",[]);
 ({tokenIn,tokenOut,orders,factory,pair,block}=zeroState);
 cfg={executorAddress:keeper.address,stateDir:mkdtempSync(join(tmp,"state-")),broadcast:false,gasPriceGwei:"400",
 fillCapQki:"0.12",dailyCapQki:"1",confirmations:1,maxOrdersPerBlock:10};
});
test("pin exact runtime code, factory, executor and treasury",async()=>{
 assert.equal(keccak256(await rpc.getCode(orders.target)),runtimeHash(factory.target,keeper.address,platform.address));
 assert.notEqual(runtimeHash(factory.target,admin.address,platform.address),runtimeHash(factory.target,keeper.address,platform.address));
});
for(const ref of [false,true])test("direct settlement with referral = "+ref,async()=>{
 const o=terms({referrer:ref?inviter.address:ZeroAddress});
 const {id,gas}=await place(o);
 assert.equal(await tokenIn.balanceOf(maker.address),100000n);
 const r=await fill(o);
 const e=event(r,"OrderFilled");
 assert.equal(e.fee,100n);assert.equal(e.reward,ref?20n:0n);
 assert.equal(await tokenIn.balanceOf(maker.address),90000n);
 assert.equal(await tokenIn.balanceOf(pair.target),reserve+9900n);
 assert.equal(await tokenIn.balanceOf(platform.address),ref?80n:100n);
 assert.equal(await tokenIn.balanceOf(inviter.address),ref?20n:0n);
 assert.equal(await tokenOut.balanceOf(maker.address),e.netOut);assert(e.netOut>=o.minOut);
 assert.equal(await tokenIn.balanceOf(orders.target)+await tokenOut.balanceOf(orders.target),0n);
 assert.equal(r.from,keeper.address);
 assert.equal(await orders.state(id),1n);
 assert.equal(await tokenIn.allowance(maker.address,orders.target),0n);
 await assert.rejects(trial(o),/Stale/);await assert.rejects(orders.connect(maker).placeOrder.staticCall(o),/Stale/);
 console.log("GAS",JSON.stringify({ref,placement:Number(gas),fill:Number(r.gasUsed),received:Number(e.netOut)}));
});
test("cumulative fees, no dust, no stale or overfill, partial then complete", async()=>{
 const o=terms();const {id}=await place(o);
 await assert.rejects(trial(o,9001n),/InvalidPart/);
 await assert.rejects(trial(o,999n),/InvalidPart/);
 await assert.rejects(trial(o,10001n),/InvalidPart/);
 const first=await fill(o,3333n);
 assert.equal(await orders.state(id),6669n);await assert.rejects(trial(o,3333n),/Stale/);
 await fill(o,3333n,6667n);
 const last=await fill(o,3334n,3334n);
 assert.equal(await tokenIn.balanceOf(inviter.address),20n);
 assert.equal(await tokenIn.balanceOf(platform.address),80n);
 assert.equal(await orders.state(id),1n);
 console.log("GAS partial first / final",Number(first.gasUsed),Number(last.gasUsed));
});
test("only maker can place and cancel, only executor fills, edits & self-invites rejected",async()=>{
 const o=terms(),c=orders.connect(maker);
 await assert.rejects(orders.placeOrder.staticCall(o),/Unauthorized/);
 for (const ref of [maker.address,orders.target,pair.target])await assert.rejects(c.placeOrder.staticCall({...o,referrer:ref}),/InvalidOrder|InvalidPair/);
 await assert.rejects(c.placeOrder.staticCall({...o,tokenOut:inviter.address}),/InvalidPair/);
 await assert.rejects(c.placeOrder.staticCall({...o,minOut:0}),/InvalidOrder/);
 const {id}=await place(o);
 await assert.rejects(orders.fillOrder.staticCall(o,base,base),/Unauthorized/);
 await assert.rejects(orders.cancelOrder.staticCall(o),/Unauthorized/);
 await assert.rejects(trial({...o,minOut:1}),/Stale/);
 await assert.rejects(trial({...o,referrer:admin.address}),/Stale/);
 await fill(o,5000n);
 const receipt=await tx(c.cancelOrder(o));assert.equal(event(receipt,"OrderCancelled").remaining,5000n);
 assert.equal(await orders.state(id),2n);
 await assert.rejects(trial(o,5000n,5000n),/Stale/);
 assert.equal(await tokenIn.balanceOf(platform.address),40n);
 console.log("GAS cancel",Number(receipt.gasUsed));
});
test("expired order and revoked allowance cannot fill",async()=>{
 const o=terms({deadline:clock+200});await place(o);await approve(0);
 await assert.rejects(trial(o),/TransferFailed/);
 await rpc.send("evm_increaseTime",[300]);await rpc.send("evm_mine",[]);
 await assert.rejects(trial(o),/Expired/);
});
test("taxed input and output, reversed direction, minimum protects actual wallet credit and rolls back fees",async()=>{
 await setup(1000,500,true);
 const credit=8910n;
 const gross=credit*997n*reserve/(reserve*1000n+credit*997n);
 const net=gross-gross*5n/100n;
 const bad=terms({minOut:net+1n});
 const {id}=await place(bad);
 await assert.rejects(trial(bad),/BelowLimit/);
 await assert.rejects(tx(orders.connect(keeper).fillOrder(bad,base,base,{gasLimit:500000n})),/revert/);
 assert.equal(await tokenIn.balanceOf(platform.address)+await tokenIn.balanceOf(inviter.address),0n);
 assert.equal(await tokenIn.allowance(maker.address,orders.target),base);
 assert.equal(await orders.state(id),base+2n);assert.equal(await tokenIn.balanceOf(maker.address),100_000n);
 const o=terms({minOut:net});await place(o);await fill(o);
 assert.equal(await tokenOut.balanceOf(maker.address),net);
 assert.equal(await tokenIn.balanceOf(pair.target),reserve+credit);
 assert.equal(await tokenIn.balanceOf(platform.address),72n);
 assert.equal(await tokenIn.balanceOf(inviter.address),18n);
});
test("extra sender debit rejected",async()=>{
 await setup(500,0);await tx(tokenIn.setExtraDebit(true));const o=terms();await place(o);
 await assert.rejects(trial(o),/TransferFailed/);
});
test("pre-existing pool balances never counted as maker input",async()=>{
 await tx(tokenIn.mint(pair.target,10000n));
 const o=terms();await place(o);const got=await trial(o);
 assert.equal(got,9900n*997n*reserve/(reserve*1000n+9900n*997n));
});
test("treasury as maker retains its share",async()=>{
 await tx(tokenIn.mint(platform.address,base));await tx(tokenIn.connect(platform).approve(orders.target,base));
 const o=terms({maker:platform.address});await tx(orders.connect(platform).placeOrder(o));await fill(o);
 assert.equal(await tokenIn.balanceOf(platform.address),80n);
});
const start=(live=false,logs=[])=>new OrderWatcher({provider:rpc,contract:orders,signer:live?keeperWallet:null,
 config:{...cfg,broadcast:live},deployment:{contractAddress:orders.target,deploymentBlock:block},
 log:(name,x)=>logs.push({name,...x})});
test("keeper observes a partial only when price warrants and sends nothing in preview",async()=>{
 const o=terms({minOut:9820n});await place(o);await assert.rejects(trial(o),/BelowLimit/);
 const logs=[];const w=start(false,logs);await w.tick();
 const plan=logs.find(l=>l.name==="limit-met");
 assert(plan,JSON.stringify(logs));assert(BigInt(plan.part)<base && BigInt(plan.part)>=o.minFill);
 assert.equal(await tokenIn.balanceOf(maker.address),100000n);
 console.log("SPLIT",plan.part,plan.received);
});
test("local chain integration: allowance-limited split, restart, receipts, next fill, day budget",async()=>{
 await approve(4000n);const o=terms();const {id}=await place(o);
 const logs=[];let watcher=start(true,logs);
 await watcher.tick();
 assert.equal(watcher.state.pending?.part,"4000",JSON.stringify(logs));
 const pending=watcher.state.pending.hash;
 await rpc.waitForTransaction(pending,1,5000);
 watcher=start(true,logs);
 await watcher.tick();assert.equal(watcher.state.pending,null);
 assert.equal(await orders.state(id),6002n);
 assert(BigInt(Object.values(watcher.state.spent)[0])>0n);
 await approve(6000n);await watcher.tick();assert.equal(watcher.state.pending?.part,"6000",JSON.stringify(logs));
 await rpc.waitForTransaction(watcher.state.pending.hash,1,5000);await watcher.tick();
 assert.equal(await orders.state(id),1n);
 assert.equal(Object.keys(watcher.state.orders).length,0);
 assert.equal(await tokenIn.balanceOf(inviter.address),20n);
});
test("simulated spend blocked by gas price, per-fill and daily caps, explicit live opt-in",async()=>{
 const o=terms();await place(o);
 const req={to:orders.target,from:keeper.address,data:abi.encodeFunctionData("fillOrder",[o,base,base])};
 await assert.rejects(gasFor(rpc,req,{...cfg,gasPriceGwei:"401"}),/cap/);
 await assert.rejects(gasFor(rpc,req,{...cfg,fillCapQki:"0.001"}),/budget/);
 cfg.dailyCapQki=null;assert.throws(()=>start(true),/caps/);
 cfg.dailyCapQki="0.001";const logs=[];const watcher=start(true,logs);
 await watcher.tick();assert.equal(watcher.state.pending,null);assert(logs.some(x=>x.name==="gas-or-nonce-hold"));
 assert.equal(await tokenIn.balanceOf(maker.address),100000n);
 assert.equal(dayCN(16*3600-1),"1970-01-01");assert.equal(dayCN(16*3600),"1970-01-02");
});
test("after a local chain reorg the watcher rebuilds the open set",async()=>{
 const mark=await rpc.send("evm_snapshot",[]);const {id}=await place(terms());const w=start();await w.tick();assert(w.state.orders[id]);
 await rpc.send("evm_revert",[mark]);await approve(0);await w.tick();assert(!w.state.orders[id]);
});
test("split search respects balance, minimum tail and all-or-none",async()=>{
 assert.equal(await findPart(1000n,1000n,990n,x=>x),null);
 assert.equal((await findPart(1000n,200n,980n,x=>x)).size,800n);
 assert.equal((await findPart(1000n,200n,1000n,x=>x<=417n?x:0n)).size,417n);
 assert.equal(await findPart(1000n,200n,1000n,()=>0n),null);
});

test("EIP-1193 adapter end to end on isolated chain: verify, approve, place, execute, cancel and recover history",async()=>{
 const {createRequire}=await import("node:module");
 const {build}=createRequire(new URL("../web/package.json",import.meta.url))("esbuild");
 const {FACTORY,TREASURY}=await import("../lib/protocol.mjs");
 await rpc.send("evm_setAccountCode",[FACTORY,await rpc.getCode(factory.target)]);
 const mockFactory=factory.attach(FACTORY);
 await tx(mockFactory.setPair(tokenIn.target,tokenOut.target,pair.target));
 const localOrder=await deploy("orders",FACTORY,keeper.address,TREASURY);
 const config={contractAddress:localOrder.target,executor:keeper.address,deploymentBlock:(await localOrder.deploymentTransaction().wait()).blockNumber,
  runtimeHash:runtimeHash(FACTORY,keeper.address,TREASURY)};
 const result=await build({entryPoints:["web/src/live.js"],bundle:true,platform:"browser",format:"esm",write:false,minify:true,
  plugins:[{name:"local",setup(b){
   b.onResolve({filter:/^build:deployment$/},()=>({path:"test",namespace:"local"}));
   b.onLoad({filter:/.*/,namespace:"local"},()=>({contents:"export const config="+JSON.stringify(config)+";export const abi="+JSON.stringify(artifact.abi)+";export const quoteRelease=null;"}));
  }}]});
 const {Desk}=await import("data:text/javascript;base64,"+Buffer.from(result.outputFiles[0].contents).toString("base64"));
 const methods=[];
 global.window={ethereum:{request:async({method,params})=>{
  methods.push(method);
  if(method==="eth_requestAccounts" || method==="eth_accounts")return [maker.address];
  if(method==="eth_sendTransaction"){
   assert.equal(params[0].from,maker.address);
   assert.equal(BigInt(params[0].gasPrice),400000000000n);
   assert.equal(BigInt(params[0].value),0n);
  }
  return rpc.send(method,params);
 }}};
 try{
  const desk=new Desk();
  const from={address:tokenIn.target,symbol:"AA",decimals:0},to={address:tokenOut.target,symbol:"BB",decimals:0};
  desk.tokens.splice(0,desk.tokens.length,from,to);
  assert.equal(await desk.connect(),maker.address);
  assert.equal((await desk.market(from,to)).spot,1);
  const o=terms();delete o.deadline;delete o.salt;
  await desk.place(o,from,to,3600,()=>{});
  await desk.sync();
  assert.equal(desk.orders.length,1);
  assert.equal(await tokenIn.allowance(maker.address,localOrder.target),base);
  const order=desk.orders[0];
  const snap=await desk.market(from,to);
  const preview=await desk.preview(order,snap,{sell:"0",buy:"0"});
  const beforeCheck=methods.filter(m=>m==="eth_sendTransaction").length;
  const checks=await desk.inspect(order,snap,preview.lots);
  assert(checks.every(t=>t.includes("试算通过")));
  assert(checks[0].includes(preview.lots[0].out.toString()));
  assert.equal(methods.filter(m=>m==="eth_sendTransaction").length,beforeCheck);
  await tx(localOrder.connect(keeper).fillOrder(order,4000n,base));
  const now=await desk.market(from,to);
  assert((await desk.inspect(order,now,preview.lots)).every(t=>t.includes("变更")));
  await desk.sync();assert.equal(desk.orders[0].remaining,6000n);
  assert.equal(desk.orders[0].fills.length,1);
  await desk.cancel(desk.orders[0]);await desk.sync();
  assert.equal(desk.orders[0].cancelled,true);
  assert.equal(methods.filter(m=>m==="eth_sendTransaction").length,3);
  assert.equal(await tokenIn.balanceOf(TREASURY),32n);
  assert.equal(await tokenIn.balanceOf(inviter.address),8n);
  const strict={...terms(),minOut:20000n,amountIn:6000n,minFill:1000n};
  await tx(localOrder.connect(maker).placeOrder(strict));await desk.sync();
  const pending=desk.orders.find(x=>!x.cancelled);
  const probes=[{part:6000n},{part:1000n}];
  assert.deepEqual(await desk.inspect(pending,await desk.market(from,to),probes),["实收低于限价","实收低于限价"]);
  await tx(tokenIn.connect(maker).approve(localOrder.target,1500n));
  assert.deepEqual(await desk.inspect(pending,await desk.market(from,to),probes),["可用授权不足","实收低于限价"]);
  assert.equal(methods.filter(m=>m==="eth_sendTransaction").length,3);
  const get=global.window.ethereum.request;
  const {planFunding}=await import("../web/src/funding.js");
  const f=await desk.funding(from);
  assert.equal(f.reserved,6000n);assert.equal(f.allowance,1500n);
  let attempts=0;
  global.window.ethereum.request=async q=>{
   if(q.method==="eth_sendTransaction"&&++attempts===2)throw Object.assign(Error("cancelled"),{code:4001});
   return get(q);
  };
  await assert.rejects(desk.place(o,from,to,3600,()=>{},planFunding(f,base)),/补足原挂单授权/);
  global.window.ethereum.request=get;
  const gap=await desk.funding(from);
  assert.equal(gap.shortfall,6000n);assert.equal(gap.count,1);
  await desk.restore(from,planFunding(gap),()=>{});
  const repaired=await desk.funding(from);
  assert.equal(repaired.allowance,6000n);assert.equal(repaired.count,1);
  await desk.place(o,from,to,3600,()=>{},planFunding(repaired,base,26000n));
  const two=await desk.funding(from);
  assert.equal(two.count,2);assert.equal(two.unused,base);
  const beforeReuse=methods.filter(m=>m==="eth_sendTransaction").length;
  await desk.place({...o,minOut:9500n},from,to,3600,()=>{},planFunding(two,base));
  assert.equal(methods.filter(m=>m==="eth_sendTransaction").length,beforeReuse+1);
  const three=await desk.funding(from);
  assert.equal(three.count,3);assert.equal(three.reserved,26000n);assert.equal(three.allowance,26000n);
  await desk.sync();
  const [latest,middle]=desk.orders.filter(x=>!x.cancelled);
  await tx(localOrder.connect(keeper).fillOrder(middle,4000n,base));
  const afterFill=await desk.funding(from);
  assert.equal(afterFill.allowance,22000n);assert.equal(afterFill.reserved,22000n);
  await desk.cancel(latest);
  const afterCancel=await desk.funding(from);
  assert.equal(afterCancel.count,2);assert.equal(afterCancel.reserved,12000n);assert.equal(afterCancel.unused,10000n);
  const calls=methods.filter(m=>m==="eth_sendTransaction").length;
  await desk.place({...o,minOut:9700n},from,to,3600,()=>{},planFunding(afterCancel,base));
  assert.equal(methods.filter(m=>m==="eth_sendTransaction").length,calls+1);
  assert.equal((await desk.funding(from)).reserved,22000n);
  global.window.ethereum.request=async q=>q.method==="eth_getCode"?"0x00":get(q);
  await assert.rejects(desk.old.guard(),/字节码/);
 }finally{delete global.window}
});

test("production runtime and treasury agree with the published manifest",async()=>{
 const m=JSON.parse(readFileSync("deployments/qki.json"));
 const {FACTORY,TREASURY,CHAIN_ID}=await import("../lib/protocol.mjs");
 const ui=await import("../web/src/domain.js");
 assert.equal(m.treasury,TREASURY);assert.equal(m.treasury,ui.TREASURY);
 assert.equal(m.factory,FACTORY);assert.equal(m.factory,ui.FACTORY);
 assert.equal(BigInt(m.chainId),CHAIN_ID);assert.equal(ui.CHAIN_ID,CHAIN_ID);
 assert.equal(runtimeHash(FACTORY,m.executor,TREASURY),m.runtimeHash);
 const {getCreateAddress}=await import("ethers");
 assert.equal(getCreateAddress({from:m.executor,nonce:3}),m.contractAddress);
});
