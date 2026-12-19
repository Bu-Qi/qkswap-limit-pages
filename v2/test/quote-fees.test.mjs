import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BrowserProvider, ContractFactory, ZeroAddress, MaxUint256, id } from "ethers";
import ganache from "ganache";
import { compile, compiledContract } from "../compile.mjs";

const old = "contracts/QKSwapLimitOrders.sol";
const source = "contracts/QKSwapQuoteFeeOrders.sol";
const mock = "test/QuoteToken.sol", fixtures = "test/Fixtures.sol";
const amount = 1_000_000n, reserve = 1_000_000_000n;
const kOut = (n, rin=reserve, rout=reserve)=>n*997n*rout/(rin*1000n+n*997n);
const taxed = (n,bps=1200n)=>n-n*bps/10000n;
const tx = async p=>(await p).wait();
const approve = (token, contract, n=amount)=>tx(token.connect(maker).approve(contract.target,n));
const event = (r,b,name)=>r.logs.filter(l=>l.address===b.target).map(l=>b.interface.parseLog(l)).find(e=>e?.name===name).args;
const transfers = (r,t)=>r.logs.filter(l=>l.address===t.target && l.topics[0]===id("Transfer(address,address,uint256)")).map(l=>t.interface.parseLog(l).args);
const place = async (o,b=book)=>event(await tx(b.connect(maker).placeOrder(o)),b,"OrderPlaced").id;
const fill = (o,n=o.amountIn,remaining=o.amountIn,b=book)=>tx(b.connect(exec).fillOrder(o,n,remaining,{gasLimit:1_200_000}));
const sim = (o,n=o.amountIn,remaining=o.amountIn)=>book.connect(exec).fillOrder.staticCall(o,n,remaining);
const claim = (owner,t)=>tx(book.connect(owner).claim(t.target));
let provider,rpc,admin,maker,exec,ref,treasury,other,book,legacy,asset,u,w,f,pU,pW,now,stamp;
let salt=1;
function order(input=asset,output=u,changes={}) {
  return {maker:maker.address,referrer:ref.address,tokenIn:input.target??input.address,tokenOut:output.target??output.address,
    amountIn:amount,minFill:1000n,minOut:1n,deadline:now+3600,salt:++salt,...changes};
}
before(async()=>{
  const files=[source,old,fixtures,mock];
  const result=compile(Object.fromEntries(files.map(s=>[s,readFileSync(s,"utf8")])));
  provider=ganache.provider({chain:{chainId:20181205,hardfork:"istanbul"},logging:{quiet:true}});
  rpc=new BrowserProvider(provider,undefined,{cacheTimeout:-1});
  rpc.pollingInterval=15;
  [admin,maker,exec,ref,treasury,other]=await Promise.all([0,1,2,3,4,5].map(i=>rpc.getSigner(i)));
  async function deploy(path,name,...args){
    const {abi,bytecode}=compiledContract(result,path,name);
    const c=await new ContractFactory(abi,bytecode,admin).deploy(...args);
    await c.waitForDeployment();
    return c;
  }
  asset=await deploy(mock,"QuoteTestToken");
  u=await deploy(mock,"QuoteTestToken");
  w=await deploy(mock,"QuoteTestToken");
  f=await deploy(fixtures,"TestFactory");
  pU=await deploy(fixtures,"TestPair",u.target,asset.target);
  pW=await deploy(fixtures,"TestPair",asset.target,w.target);
  for(const [q,p] of [[u,pU],[w,pW]]){
    await tx(f.setPair(q.target,asset.target,p.target));
    await tx(asset.mint(p.target,reserve));
    await tx(q.mint(p.target,reserve));
    await tx(p.sync());
  }
  await tx(asset.setRate(1200,false));
  const args=[f.target,exec.address,treasury.address];
  legacy=await deploy(old,"QKSwapLimitOrders",...args);
  book=await deploy(source,"QKSwapQuoteFeeOrders",...args,asset.target,u.target,w.target);
  for(const t of [asset,u,w]){
    await tx(t.mint(maker.address,10n*amount));
    await approve(t,book);
    await approve(t,legacy);
  }
  now=(await rpc.getBlock("latest")).timestamp;
  stamp=await rpc.send("evm_snapshot",[]);
});
beforeEach(async()=>{
  assert(await rpc.send("evm_revert",[stamp]));
  stamp=await rpc.send("evm_snapshot",[]);
});
after(async()=>{await provider?.disconnect();});

for (const sell of [true,false]) for(const useUSD of [true,false]){
  test((sell?"sell":"buy")+" asset vs "+(useUSD?"USDT":"WQKI")+" with referral and two claims",async()=>{
    const q=useUSD?u:w,p=useUSD?pU:pW;
    const [a,b]=sell?[asset,q]:[q,asset];
    const gross=sell?kOut(taxed(amount)):amount;
    const fee=gross/100n, reward=gross/500n;
    const net=sell?gross-fee:taxed(kOut(amount-fee));
    const o=order(a,b,{minOut:net});
    const oid=await place(o);
    assert.equal(await book.orderId(o),oid);
    assert.equal(await sim(o),net);
    const r=await fill(o);
    const e=event(r,book,"OrderFilled");
    assert.deepEqual([e.feeToken,e.quoteBase,e.fee,e.reward,e.netOut,e.remaining],
      [q.target,gross,fee,reward,net,0n]);
    assert.equal(await book.state(oid),1n);
    assert.equal(await a.balanceOf(maker.address),9n*amount);
    assert.equal(await a.allowance(maker.address,book.target),0n);
    assert.equal(await b.balanceOf(maker.address),10n*amount+net);
    assert.equal(await asset.balanceOf(book.target),0n);
    assert.equal(await q.balanceOf(book.target),fee);
    assert.equal(await book.totalOwed(q.target),fee);
    assert.equal(await q.balanceOf(ref.address)+await q.balanceOf(treasury.address),0n);
    assert.equal(await asset.balanceOf(ref.address)+await asset.balanceOf(treasury.address),0n);
    assert.equal(await book.claimable(q.target,ref.address),reward);
    assert.equal(await book.claimable(q.target,treasury.address),fee-reward);
    const logs=transfers(r,asset);
    assert.equal(logs.length,3);
    assert.equal(logs[0].to,sell?p.target:maker.address);
    assert(logs.every(l=>l.from===(sell?maker.address:p.target)));
    assert.equal(transfers(r,q).length,2);
    assert.equal(r.logs.filter(l=>l.address===book.target).length,1);
    await assert.rejects(book.connect(other).claim.staticCall(q.target),/NothingToClaim/);
    await assert.rejects(book.connect(ref).claim.staticCall(asset.target),/InvalidPair/);
    const r1=await claim(ref,q);
    assert.equal(event(r1,book,"Claimed").amount,reward);
    assert.equal(transfers(r1,asset).length,0);
    assert.equal(await q.balanceOf(ref.address),reward);
    await assert.rejects(book.connect(ref).claim.staticCall(q.target),/NothingToClaim/);
    await claim(treasury,q);
    assert.equal(await q.balanceOf(treasury.address),fee-reward);
    assert.equal(await book.totalOwed(q.target),0n);
    assert.equal(await q.balanceOf(book.target),0n);
  });
}

test("replay identical block, order and 12% tax through V2 and quote settlement",async()=>{
  for(const sell of [true,false]){
    const o=sell?order():order(u,asset);
    const snapshot=await rpc.send("evm_snapshot",[]);
    await place(o,legacy);
    const a=await fill(o,amount,amount,legacy);
    const oldLogs=transfers(a,asset);
    assert.equal(oldLogs.length,sell?9:3);
    if(sell){
      assert.equal(await asset.balanceOf(ref.address),taxed(amount/500n));
      assert.equal(await asset.balanceOf(treasury.address),taxed(amount/100n-amount/500n));
    }
    assert(await rpc.send("evm_revert",[snapshot]));
    await place(o);
    const b=await fill(o);
    const currentLogs=transfers(b,asset);
    assert.equal(currentLogs.length,3);
    const stats=r=>({asset:transfers(r,asset).length,quote:transfers(r,u).length,gas:Number(r.gasUsed)});
    console.log("LOCAL_FIXTURE",JSON.stringify({sell,old:stats(a),new:stats(b)}));
  }
});
for(const sell of [true,false]){
  test((sell?"sell":"buy")+" split rounding, dynamic taxes, interim claim, final close",async()=>{
    const o=sell?order():order(u,asset);
    const oid=await place(o);
    let left=amount,basis=0n,fees=0n,rewards=0n,received=0n;
    const parts=[123_457n,333_359n,262_689n,280_495n];
    for (const [i,n] of parts.entries()){
      await tx(asset.setRate([1200,3000,15,6500][i],false));
      const r=await fill(o,n,left);
      const e=event(r,book,"OrderFilled");
      assert.equal(transfers(r,asset).length,3);
      assert.equal(e.quoteBase,sell?e.netOut+e.fee:n);
      left-=n; basis+=e.quoteBase;fees+=e.fee;rewards+=e.reward;received+=e.netOut;
      assert.equal(e.remaining,left);
      assert.equal(fees,basis/100n);
      assert.equal(rewards,basis/500n);
      assert.equal(await book.feeCarry(oid),left?basis%500n:0n);
      assert.equal(await book.totalOwed(u.target),await u.balanceOf(book.target));
      assert.equal(await book.state(oid),left?left+2n:1n);
      if(i===0)await claim(ref,u);
    }
    assert.equal(left,0n);
    assert.equal(await (sell?u:asset).balanceOf(maker.address),10n*amount+received);
    assert.equal(await book.claimable(u.target,treasury.address),fees-rewards);
    await claim(ref,u);
    assert.equal(await u.balanceOf(ref.address),rewards);
    await assert.rejects(sim(o),/Stale/);
  });

  test((sell?"sell":"buy")+" one-atom net shortfall reverts all balances, accrual and allowance",async()=>{
    const [a,b]=sell?[asset,u]:[u,asset];
    const gross=kOut(taxed(amount));
    const net=sell?gross-gross/100n:taxed(kOut(990000n));
    const o=order(a,b,{minOut:net+1n}),oid=await place(o);
    await assert.rejects(sim(o),/BelowLimit/);
    await assert.rejects(fill(o),/revert/);
    assert.equal(await book.state(oid),amount+2n);
    assert.equal(await book.totalOwed(u.target),0n);
    assert.equal(await book.claimable(u.target,ref.address),0n);
    assert.equal(await u.balanceOf(book.target),0n);
    assert.equal(await asset.balanceOf(maker.address),10n*amount);
    assert.equal(await u.balanceOf(maker.address),10n*amount);
    assert.equal(await a.allowance(maker.address,book.target),amount);
    assert.equal(await u.balanceOf(pU.target),reserve);
    assert.equal(await asset.balanceOf(pU.target),reserve);
  });
}

test("only an eligible pair, immutable referrer, maker control, no replay or small remainder",async()=>{
  const o=order(),c=book.connect(maker);
  for(const invalid of [maker.address,book.target,asset.target,pU.target,w.target,f.target]){
    await assert.rejects(c.placeOrder.staticCall({...o,referrer:invalid}),/InvalidOrder|InvalidPair/);
  }
  for(const [a,b] of [[u,w],[w,u],[asset,other],[other,u],[asset,asset]]){
    await assert.rejects(c.placeOrder.staticCall(order(a,b)),/InvalidPair/);
  }
  await assert.rejects(c.placeOrder.staticCall(order(u,asset,{minFill:499n})),/InvalidPart/);
  await assert.rejects(book.placeOrder.staticCall(o),/Unauthorized/);
  const oid=await place(o);
  await assert.rejects(book.fillOrder.staticCall(o,amount,amount),/Unauthorized/);
  await assert.rejects(book.cancelOrder.staticCall(o),/Unauthorized/);
  await assert.rejects(sim({...o,referrer:other.address}),/Stale/);
  await assert.rejects(sim(o,amount-1n),/InvalidPart/);
  await assert.rejects(sim(o,999n),/InvalidPart/);
  await assert.rejects(sim(o,amount+1n),/InvalidPart/);
  const r=await fill(o,amount/2n);
  const e=event(r,book,"OrderFilled");
  await assert.rejects(sim(o),/Stale/);
  await tx(c.cancelOrder(o));
  assert.equal(await book.state(oid),2n);
  assert.equal(await book.claimable(u.target,ref.address),e.reward);
  await assert.rejects(sim(o,amount/2n,amount/2n),/Stale/);
  await assert.rejects(c.placeOrder.staticCall(o),/Stale/);
});

test("no inviter, nonstandard empty ERC20 responses, and no accidental surplus payouts",async()=>{
  await tx(u.silent(book.target));
  await tx(u.mint(book.target,9191n));
  const o=order(u,asset,{referrer:ZeroAddress});
  await place(o);
  const e=event(await fill(o),book,"OrderFilled");
  assert.equal(e.reward,0n);
  assert.equal(e.fee,amount/100n);
  assert.equal(await book.claimable(u.target,ZeroAddress),0n);
  assert.equal(await book.claimable(u.target,treasury.address),e.fee);
  await claim(treasury,u);
  assert.equal(await u.balanceOf(book.target),9191n);
  assert.equal(await u.balanceOf(treasury.address),e.fee);
  assert.equal(await book.totalOwed(u.target),0n);
});

test("asset sender extra debit, expiry, revoked allowance and forged pool rejected",async()=>{
  const o=order();
  await place(o);
  await tx(asset.setRate(1000,true));
  await assert.rejects(sim(o),/TransferFailed/);
  await tx(asset.setRate(1000,false));
  await approve(asset,book,0n);
  await assert.rejects(sim(o),/TransferFailed/);
  await tx(f.setPair(asset.target,u.target,pW.target));
  await assert.rejects(sim(o),/InvalidPair/);
  await rpc.send("evm_increaseTime",[3800]);
  await rpc.send("evm_mine",[]);
  await assert.rejects(sim(o),/Expired/);
});

test("pre-existing pool surplus is excluded from settlement",async()=>{
  await tx(asset.mint(pU.target,50_000n));
  const o=order();
  await place(o);
  const e=event(await fill(o),book,"OrderFilled");
  assert.equal(e.quoteBase,kOut(taxed(amount)));
});

test("reject unexpected quote tax on input, output or withdrawal without losing existing credits",async()=>{
  const a=order(u,asset),b=order();
  await place(a);await place(b);
  await tx(u.setRate(300,false));
  await assert.rejects(sim(a),/TransferFailed/);
  await assert.rejects(sim(b),/TransferFailed/);
  await tx(u.setRate(0,false));
  await fill(a);
  await tx(u.setRate(1000,false));
  const before=await book.claimable(u.target,ref.address);
  await assert.rejects(book.connect(ref).claim.staticCall(u.target),/TransferFailed/);
  await assert.rejects(tx(book.connect(ref).claim(u.target,{gasLimit:400000})),/revert/);
  assert.equal(await book.claimable(u.target,ref.address),before);
  assert.equal(await book.totalOwed(u.target),amount/100n);
  await tx(u.setRate(0,false));
  await tx(u.reject(ref.address));
  await assert.rejects(book.connect(ref).claim.staticCall(u.target),/TransferFailed/);
  await fill(b);
  await claim(treasury,u);
  assert.equal(await book.totalOwed(u.target),await book.claimable(u.target,ref.address));
  await tx(u.reject(ZeroAddress));
  await claim(ref,u);
  assert.equal(await u.balanceOf(book.target),0n);
});

test("reentrant callbacks blocked during trade and withdrawal",async()=>{
  const o=order();
  await place(o);
  await tx(asset.reenter(book.target,book.interface.encodeFunctionData("cancelOrder",[o])));
  await fill(o);
  assert.equal(await asset.blocked(),true);
  await tx(u.reenter(book.target,book.interface.encodeFunctionData("claim",[u.target])));
  await claim(ref,u);
  assert.equal(await u.blocked(),true);
  assert.equal(await book.claimable(u.target,ref.address),0n);
});

test("one claim collects multiple orders, no cross-token or cross-beneficiary leakage",async()=>{
  const list=[order(u,asset,{amountIn:400000n}),order(u,asset,{amountIn:600000n}),order(w,asset)];
  for (const o of list){ await place(o);await fill(o); }
  assert.equal(await book.claimable(u.target,ref.address),amount/500n);
  assert.equal(await book.claimable(w.target,ref.address),amount/500n);
  const r=await claim(ref,u);
  assert.equal(transfers(r,u).length,1);
  assert.equal(await u.balanceOf(ref.address),2000n);
  assert.equal(await book.claimable(w.target,ref.address),amount/500n);
  assert.equal(await book.totalOwed(w.target),amount/100n);
  assert.equal(await book.totalOwed(u.target),amount/100n-amount/500n);
});

test("128-bit upper boundary cannot collide with a terminal status",async()=>{
  const top=MaxUint256>>128n;
  const o=order(asset,u,{amountIn:top,minOut:top});
  const oid=await place(o);
  assert.equal(await book.state(oid),top+2n);
  await tx(book.connect(maker).cancelOrder(o));
  assert.equal(await book.state(oid),2n);
});
test("treasury as inviter, no double claim, and independent outstanding referrals",async()=>{
  await approve(u,book,3n*amount);
  for(const beneficiary of [treasury,ref,other]){
    const o=order(u,asset,{referrer:beneficiary.address});
    await place(o);
    await fill(o);
  }
  assert.equal(await book.totalOwed(u.target),30000n);
  assert.equal(await book.claimable(u.target,treasury.address),26000n);
  await claim(treasury,u);
  assert.equal(await book.totalOwed(u.target),4000n);
  await assert.rejects(book.connect(treasury).claim.staticCall(u.target),/NothingToClaim/);
  await claim(other,u);
  assert.equal(await u.balanceOf(ref.address),0n);
  assert.equal(await book.claimable(u.target,ref.address),2000n);
  await claim(ref,u);
  assert.equal(await book.totalOwed(u.target),0n);
  assert.equal(await u.balanceOf(book.target),0n);
});

test("partial sale followed by platform withdrawal and another sale preserves open carry",async()=>{
  const o=order();
  const oid=await place(o);
  await fill(o,405789n);
  const residue=await book.feeCarry(oid);
  const debt=await book.claimable(u.target,ref.address);
  await claim(treasury,u);
  assert.equal(await book.feeCarry(oid),residue);
  assert.equal(await book.totalOwed(u.target),debt);
  await fill(o,594211n,594211n);
  assert.equal(await book.state(oid),1n);
  assert.equal(await book.totalOwed(u.target),await u.balanceOf(book.target));
  await claim(ref,u);
  await claim(treasury,u);
  assert.equal(await u.balanceOf(book.target),0n);
});

test("three books: V3-only placement, old cancellation, shared reservations, separate reward claims",async()=>{
 const {createRequire}=await import("node:module");
 const {build}=createRequire(new URL("../web/package.json",import.meta.url))("esbuild");
 const {FACTORY,TREASURY}=await import("../web/src/domain.js");
 const {TOKENS}=await import("../web/src/domain.js");
 const {keccak256}=await import("ethers");
 await rpc.send("evm_setAccountCode",[FACTORY,await rpc.getCode(f.target)]);
 const fac=f.attach(FACTORY);
 const tokens=[];
 for(const [baseToken,known] of [[asset,TOKENS.CCT],[u,TOKENS.USDT],[w,TOKENS.WQKI]]){
  await rpc.send("evm_setAccountCode",[known.address,await rpc.getCode(baseToken.target)]);
  const t=baseToken.attach(known.address);
  tokens.push(t);
  await tx(t.mint(maker.address,10n*amount));
 }
 const [c,usd,wrapped]=tokens;

 const unified = "contracts/QKSwapUnifiedOrders.sol";
 const compiled=compile(Object.fromEntries([source,old,unified,fixtures].map(path=>[path,readFileSync(path,"utf8")])));
 async function install(path,name,...args){
  const a=compiledContract(compiled,path,name);
  const instance=await new ContractFactory(a.abi,a.bytecode,admin).deploy(...args);
  await instance.waitForDeployment();
  const config={contractAddress:instance.target,executor:exec.address,deploymentBlock:(await instance.deploymentTransaction().wait()).blockNumber,
   runtimeHash:keccak256(await rpc.getCode(instance.target))};
  return {instance,config,abi:a.abi};
 }
 const a=await install(old,"QKSwapLimitOrders",FACTORY,exec.address,TREASURY);
 const b=await install(source,"QKSwapQuoteFeeOrders",FACTORY,exec.address,TREASURY,c.target,usd.target,wrapped.target);
 const v=await install(unified,"QKSwapUnifiedOrders",FACTORY,exec.address,TREASURY,usd.target,wrapped.target);
 for(const q of [usd,wrapped]){
  const {instance:p}=await install(fixtures,"TestPair",c.target,q.target);
  await tx(fac.setPair(c.target,q.target,p.target));
  await tx(c.mint(p.target,reserve));await tx(q.mint(p.target,reserve));await tx(p.sync());
 }
 const result=await build({entryPoints:["web/src/live.js"],bundle:true,platform:"browser",format:"esm",write:false,
  plugins:[{name:"local",setup(build){
   build.onResolve({filter:/^build:deployment$/},()=>({path:"test",namespace:"local"}));
   build.onLoad({filter:/.*/,namespace:"local"},()=>({contents:"export const config="+JSON.stringify(a.config)+";export const abi="+JSON.stringify(a.abi)+";export const quoteRelease="+JSON.stringify({config:b.config,abi:b.abi})+";export const unifiedRelease="+JSON.stringify({config:v.config,abi:v.abi})+";"}));
  }}]});
 const {Desk}=await import("data:text/javascript;base64,"+Buffer.from(result.outputFiles[0].contents).toString("base64"));
 let account=maker.address;
 const sends=[];
 global.window={ethereum:{request:async({method,params})=>{
  if(method==="eth_accounts" || method==="eth_requestAccounts")return [account];
  if(method==="eth_sendTransaction"){const t=params[0];assert.equal(t.from,account);assert.equal(BigInt(t.gasPrice),400000000000n);sends.push(t);}
  return rpc.send(method,params);
 }}};
 try {
  const o=order(c,usd);
  await tx(a.instance.connect(maker).placeOrder(o));
  await tx(b.instance.connect(maker).placeOrder(o));
  const d=new Desk();await d.connect();await d.sync();
  assert.equal(d.orders.length,2);assert.equal(d.syncWarning,"");
  const T=TOKENS;
  const budget=await d.funding(T.CCT,T.USDT);
  assert.equal(budget.otherReserved,2n*amount);assert.equal(budget.free,8n*amount);
  for(const [i,j] of [[T.CCT,T.USDT],[T.LUC,T.WQKI],[T.WQKI,T.USDT],[T.USDT,T.WQKI]]){
   assert.equal(d.contractFor(i,j),v.instance.target);
   assert.equal(d.contractFor(j,i),v.instance.target);
  }
  assert.throws(()=>d.contractFor(T.LUC,T.CCT),/USDT/);
  await assert.rejects(d.place(order(c,T.LUC),T.CCT,T.LUC,3600,()=>{}),/USDT/);
  assert.equal(sends.length,0);
  for(const [q,to] of [[usd,T.USDT],[wrapped,T.WQKI]]){
    const n=order(c,q);
    await d.place(n,T.CCT,to,3600,()=>{});
    await d.sync();
    const stored=d.orders.find(x=>x.book===v.instance.target&&x.tokenOut===to.address);
    assert(stored);
    assert.equal(await c.allowance(maker.address,a.instance.target),0n);
    assert.equal(await c.allowance(maker.address,b.instance.target),0n);
    assert.equal(await c.allowance(maker.address,v.instance.target),amount);
    await tx(v.instance.connect(exec).fillOrder(stored,amount,amount,{gasLimit:625000}));
  }
  const oldOrder=d.orders.find(x=>x.book===a.instance.target);
  await d.cancel(oldOrder);assert.equal(sends.at(-1).to,a.instance.target);
  await approve(c,b.instance);
  await tx(b.instance.connect(exec).fillOrder(o,amount,amount,{gasLimit:625000}));
  await d.sync();
  assert(d.orders.find(x=>x.book===a.instance.target).cancelled);
  assert.equal((await d.funding(T.CCT,T.WQKI)).otherReserved,0n);
  // A single explicit maximum approval covers two different quote pairs.
  const {maximumFunding,planFunding}=await import("../web/src/funding.js");
  const approvalCount=()=>sends.filter(s=>s.to===c.target&&s.data.slice(0,10)==="0x095ea7b3").length;
  const initialCount=approvalCount();
  const first=maximumFunding(await d.funding(T.CCT,T.USDT),amount);
  assert.equal(first.target,MaxUint256);
  await d.place(order(c,usd),T.CCT,T.USDT,3600,()=>{},first);
  assert.equal(await c.allowance(maker.address,v.instance.target),MaxUint256);
  assert.equal(approvalCount(),initialCount+1);
  const second=maximumFunding(await d.funding(T.CCT,T.WQKI),amount);
  assert.equal(second.steps.length,0);
  await d.place(order(c,wrapped),T.CCT,T.WQKI,3600,()=>{},second);
  assert.equal(approvalCount(),initialCount+1);
  assert.equal(await c.allowance(maker.address,a.instance.target),0n);
  assert.equal(await c.allowance(maker.address,b.instance.target),0n);
  const snapshot=await d.funding(T.CCT,T.USDT);
  await assert.rejects(d.revoke(T.CCT,{...snapshot,book:b.instance.target}),/重新核对/);
  await assert.rejects(d.revoke(T.CCT,{...snapshot,allowance:1n}),/额度已变化/);
  assert.equal(approvalCount(),initialCount+1);
  await d.revoke(T.CCT,snapshot);
  assert.equal(await c.allowance(maker.address,v.instance.target),0n);
  assert.equal(approvalCount(),initialCount+2);
  const restored=await d.funding(T.CCT,T.USDT);
  assert.equal(restored.reserved,snapshot.reserved);
  assert.equal(restored.shortfall,restored.reserved);
  await d.restore(T.CCT,planFunding(restored),()=>{});
  assert.equal(await c.allowance(maker.address,v.instance.target),restored.reserved);
  account=ref.address;const inviter=new Desk();await inviter.connect();await inviter.sync();
  assert.equal(inviter.rewards.length,3);
  const currentPage=inviter.rewardPage(),pastPage=inviter.rewardPage(true);
  assert.equal(currentPage.target,v.instance.target);
  assert.equal(currentPage.records.length,2);
  assert(currentPage.records.every(r=>r.book===v.instance.target));
  assert.equal(pastPage.target,b.instance.target);
  assert.equal(pastPage.records.length,1);
  assert(pastPage.records.every(r=>r.book===b.instance.target));
  const direct={book:a.instance.target,accrued:false};
  inviter.rewards.push(direct);
  assert.equal(inviter.rewardPage().records.length,2);
  assert(inviter.rewardPage(true).records.includes(direct));
  inviter.rewards.pop();
  const sentBefore=sends.length;
  for(const page of [currentPage,pastPage]){
   const rows=await inviter.claimables(page.target);
   assert.equal(rows.length,2);assert(rows.every(r=>r.book===page.target));
   assert.equal(rows.filter(r=>r.amount>0n).length,page===pastPage?1:2);
  }
  await assert.rejects(inviter.claimables(a.instance.target),/不支持/);
  assert.equal(sends.length,sentBefore);
  const credits=await inviter.claimables();
  assert.equal(credits.length,4);assert.equal(credits.filter(x=>x.amount>0n).length,3);
  await assert.rejects(inviter.claim(T.USDT,a.instance.target),/不支持/);
  const oldBalance=await b.instance.claimable(usd.target,account);
  assert.ok(oldBalance>0n);
  for(const {asset:token,amount:credit,book:target} of credits){
   if(credit===0n)continue;
   await inviter.claim(token,target);
   assert.equal(sends.at(-1).to,target);
   if(target===v.instance.target)assert.equal(await b.instance.claimable(usd.target,account),oldBalance);
  }
  assert((await inviter.claimables()).every(r=>r.amount===0n));
 }finally{delete global.window}
});
