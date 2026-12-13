import test from "node:test";
import assert from "node:assert/strict";
import {AbiCoder,encodeBytes32String,id,toBeHex,toQuantity} from "ethers";
import {readFileSync} from "node:fs";
import {TOKENS,CHAIN_ID,ZERO,FACTORY} from "../web/src/domain.js";
import {SCALE,parse,format,centered,levels,spot,move,paperPool,start,account,advance,nextPrice,tradeQuote,pack,unpack} from "../grid/engine.js";
import {reader} from "../grid/market.js";

const {USDT,WQKI,LUC,CCT}=TOKENS;
const pool=paperPool(WQKI,USDT,parse("2.4"),parse("48000",6));
const input={low:"1.92",high:"2.88",count:"8",kind:"linear",inventory:"dual",budget:"1000",service:"1"};
const setup=(args={},p=pool)=>start(p,{...input,...args});
const tick=(s,v)=>advance(s,move(s.origin,parse(v)),s.ticks+1);
const step=(s,up)=>advance(s,move(s.origin,nextPrice(s,up)),s.ticks+1);

test("arithmetic and geometric levels use integer precision and exact endpoints",()=>{
 assert.deepEqual(levels(1n,81n,4,"ratio"),[1n,3n,9n,27n,81n]);
 assert.deepEqual(levels(17n,27n,3,"linear"),[17n,20n,23n,27n]);
 assert.equal(spot(pool),parse("2.4"));
 const z=levels(5n,10n**48n,50,"ratio");
 assert.equal(z.length,51);assert(z.every((v,i)=>i===0||v>z[i-1]));
 assert.equal(format(parse("0.000000000000000000000012")),"0.000000000000000000000012");
 assert.throws(()=>levels(1n,3n,4,"ratio"));
 for(const n of ["",NaN,"1e6","0x10",-1,"1.00000001"])assert.throws(()=>parse(n,6));
 for(const arg of [{budget:"0"},{count:51},{count:"2.3"},{count:1},{low:"2.4"},{high:"2"},{service:"100"},{buyTax:"1.111"},{gas:"125"},{inventory:"debt"}])assert.throws(()=>setup(arg));
});
test("symmetric ranges keep the middle exact and compare against the original untouched assets",()=>{
 const p={...pool,x:654447602046416n,y:117233991800n,base:CCT};
 for(const width of [5,10,20]){
  const s=setup(centered(spot(p),width),p);
  assert.equal(s.bounds[4],spot(p));assert.equal(s.cells.filter(c=>c.qty).length,4);
  assert.equal(account(s).excess,0n);
  const fills=step(s,false);
  assert(fills.length);
  const a=account(s);
  assert.equal(a.excess,a.pnl-a.holdPnl);
  assert.equal(a.holdPnl,s.initialCash+s.initialHeld*s.pool.y/s.pool.x-s.budget);
  assert(a.excess<0n);
 }
});
test("initial allocation has exactly zero P&L including low precision pairs",()=>{
 for(const [b,q] of [[WQKI,USDT],[LUC,USDT],[CCT,LUC],[LUC,WQKI]]){
  const p=paperPool(b,q,parse("2.4"),parse("50000",q.decimals));
  const s=setup({count:12},p),a=account(s);
  assert.equal(a.pnl,0n);assert.equal(a.total,s.budget);assert(a.available>=0n);
  assert.equal(unpack(pack({...s,symbol:"123n"})).symbol,"123n");
  assert.deepEqual(unpack(pack(s)),s);
 }
});
test("fees prevent a false touch fill, both legs re-arm the same cell using exact receipts",()=>{
 const s=setup({gas:"0.05",buyTax:"2",sellTax:"3",quoteTax:"0.1"});
 assert.equal(tick(s,"2.28").length,0);
 const [buy]=step(s,false);
 assert.equal(buy.sell,false);assert.equal(buy.i,3);assert.equal(buy.again,parse("2.40"));
 assert.equal(buy.service,1250000n);assert.equal(buy.inputTax,(buy.pay-buy.service)/1000n);
 assert.equal(buy.out,buy.gross-buy.gross*2n/100n);
 assert.equal(s.cells[3].qty,buy.out);assert(buy.net<=buy.limit);
 assert.equal(tick(s,"2.4").length,0);
 const [sell]=step(s,true);
 assert.equal(sell.sell,true);assert.equal(sell.pay,buy.out);assert.equal(sell.again,buy.limit);
 assert.equal(sell.inputTax,(sell.pay-sell.service)*3n/100n);
 assert.equal(sell.outputTax,sell.gross/1000n);
 assert(sell.net>=sell.limit);assert.equal(s.cells[3].qty,0n);assert.equal(s.realized,sell.out-buy.pay);
 assert.equal(s.gas,100000n);assert.equal(account(s).cycles,1);assert.equal(account(s).pnl,s.realized+account(s).floating-s.gas);
});
test("crossed levels share price impact and never fill twice per observation",()=>{
 const s=setup(),orders=tick(s,"1.5");
 assert.deepEqual(orders.map(t=>t.i),[3,2,1,0]);
 for(let i=1;i<orders.length;i++)assert(orders[i].out<orders[i-1].out);
 const ask=tick(s,"3.5");
 assert.deepEqual(ask.map(t=>t.i),[0,1,2,3,4,5,6,7]);
 assert.equal(new Set(ask.map(v=>v.i)).size,8);assert.equal(account(s).held,0n);
 assert.equal(account(s).pnl,s.realized);
});
test("finite depth blocks later fills which would pass in isolation",()=>{
 const s=setup({budget:"16000"}),p=move(s.origin,parse("1.85"));
 const isolated=s.cells.filter(c=>!c.qty&&tradeQuote(s,c,p).ok).length;
 const matched=advance(s,p,1);
 assert(matched.length>0&&matched.length<isolated);
});
test("quote only starts flat and upper buys must first be armed",()=>{
 const s=setup({inventory:"cash"});
 assert.equal(account(s).held,0n);assert.equal(s.cash,s.budget);
 assert.equal(s.cells.filter(c=>!c.armed).length,3);
 assert.equal(tick(s,"2.4").length,0);
 assert.equal(tick(s,"2.8").length,0);assert(s.cells.every(c=>c.armed));
 assert(tick(s,"2.4").length>=1);
});
test("same or earlier blocks are ignored and an alien pair cannot change balances",()=>{
 const s=setup({},{...pool,block:9,pair:"test"});
 const before=pack(s);
 for(const block of [8,9])assert.deepEqual(advance(s,{...move(s.origin,parse("2")),block},10),[]);
 assert.throws(()=>advance(s,{...s.pool,pair:"other",block:10},10));
 assert.equal(pack(s),before);
 assert(advance(s,{...move(s.origin,parse("2")),block:10},11).length>0);
});
test("many alternating observations preserve balances and cap only history, never totals",()=>{
 const s=setup({kind:"ratio",gas:"0.2",count:20,service:"1.2",buyTax:"3",sellTax:"2"});
 let n=0,fees=0n;
 for(let i=0;i<130;i++){
  const fills=tick(s,i%2?"3.7":"1.4");
  n+=fills.length;
  for(const f of fills){
   assert(f.sell?f.net>=f.limit:f.net<=f.limit);
   fees+=f.feeValue;
  }
  const a=account(s);assert(a.available>=0n);assert(a.held>=0n);
  assert.equal(s.cash+s.cells.reduce((v,c)=>v+c.basis,0n),s.budget+s.realized);
  assert.equal(a.pnl,s.realized+a.floating-s.gas);
 }
 assert.equal(s.n,n);assert.equal(s.fees,fees);assert.equal(s.gas,200000n*BigInt(n));
 assert.equal(s.trades.length,500);assert.equal(s.marks.length,120);
});

const abi=AbiCoder.defaultAbiCoder(),pair=toBeHex(9999,20);
const encode=(type,value)=>abi.encode([type],[value]);
const header=h=>({number:toQuantity(h),timestamp:toQuantity(h+10000),hash:toBeHex(h,32)});
const reserves=(a,b)=>abi.encode(["uint112","uint112"],[BigInt(a)*10n**6n,BigInt(b)*10n**8n]);
const event=(h,i,a,b)=>({blockNumber:toQuantity(h),blockHash:header(h).hash,blockTimestamp:header(h).timestamp,
 address:pair,topics:[id("Sync(uint112,uint112)")],data:reserves(a,b),logIndex:toQuantity(i)});
function mock(v={}){
 const requests=[];
 const rpc=async tasks=>tasks.map(([method,arg,tag])=>{
  requests.push([method,arg,tag]);
  if(method==="eth_chainId")return {result:toQuantity(v.chain||CHAIN_ID)};
  if(method==="eth_getBlockByNumber"){
   const h=header(arg==="latest"?v.height||5000:Number(arg));
   if(v.fork&&arg!=="latest")h.hash=toBeHex(2001,32);
   return {result:h};
  }
  if(method==="eth_getLogs")return {result:v.logs||[event(4990,0,60,25),event(4000,1,54,25),event(4000,0,51,25)]};
  assert.equal(method,"eth_call");
  const sel=arg.data.slice(0,10);
  assert.equal(typeof tag,"string");assert.notEqual(tag,"latest");
  if(sel==="0xe6a43905"){
   assert.equal(arg.to,FACTORY);return {result:encode("address",v.pair||pair)};
  }
  if(sel==="0x0902f1ac"&&tag===toQuantity(3800)&&v.pruned)return {error:{message:"pruned"}};
  const symbols={ "0x0dfe1681":encode("address",USDT.address),"0xd21220a7":encode("address",v.base||CCT.address),
   "0x0902f1ac":reserves(tag===toQuantity(3800)?50:60,25),"0x313ce567":encode("uint8",arg.to===USDT.address?6:v.decimals??8),
   "0x95d89b41":encodeBytes32String(v.symbol||"USDT")};
  assert(sel in symbols);
  return {result:symbols[sel]};
 });
 return {market:reader(rpc,()=>v.now||15001),requests};
}
test("factory identity, USDT orientation and pinned reads by pair or two addresses",async()=>{
 const {market,requests}=mock(),p=await market.resolve({pair});
 assert.equal(p.base0,false);assert.equal(p.quote.symbol,"USDT");assert.equal(p.base.symbol,"CCT");
 assert.equal(spot(p),24n*SCALE/10n);
 const b=await market.resolve({base:USDT.address,quote:CCT.address});
 assert.deepEqual(b,p);assert.equal(await market.observe(p),p);
 assert(requests.every(([m])=>["eth_chainId","eth_getBlockByNumber","eth_call"].includes(m)));
});
test("unknown tickers are sanitized, differentiated by address and never overwrite known assets",async()=>{
 const m=mock({base:toBeHex(3,20),symbol:"<USDT>"}).market;
 const p=await m.resolve({pair});
 assert.equal(p.base.symbol,"USDT·0003");assert.equal(p.quote.symbol,"USDT");
});
test("wrong network, spoof pool, missing reserves, stale or reorged data fail closed",async()=>{
 for(const config of [{chain:1},{pair:ZERO},{now:15200},{fork:true},{decimals:38},{decimals:9}])
  await assert.rejects(()=>mock(config).market.resolve({pair}));
 await assert.rejects(()=>mock().market.resolve({pair:ZERO}));
 await assert.rejects(()=>mock().market.resolve({base:WQKI.address,quote:USDT.address}));
 const p=await mock().market.resolve({pair});
 await assert.rejects(()=>mock({fork:true,height:5001}).market.observe(p));
 await assert.rejects(()=>mock({height:4999}).market.observe(p));
});
test("history sorts blocks, collapses intra-block changes, cross-checks closing reserves and exposes pruned start",async()=>{
 const m=mock().market,p=await m.resolve({pair});
 const full=await m.history(p);
 assert.equal(full.truncated,false);assert.equal(full.origin.block,3800);
 assert.deepEqual(full.steps.map(t=>t.block),[4000,4990]);assert.equal(full.steps[0].y,54000000n);
 const trimmed=await mock({pruned:true}).market.history(p);
 assert.equal(trimmed.truncated,true);assert.equal(trimmed.origin.block,4000);assert.equal(trimmed.steps.length,1);
 await assert.rejects(()=>mock({pruned:true,logs:[]}).market.history(p));
 await assert.rejects(()=>mock({logs:[event(4000,1,59,25)]}).market.history(p));
 await assert.rejects(()=>mock({logs:[{...event(4000,0,60,25),removed:true}]}).market.history(p));
});
test("published page has no wallet operations or external script tags",()=>{
 const html=readFileSync(new URL("../grid/index.html",import.meta.url),"utf8");
 assert.match(html,/connect-src https:\/\/rpc2\.qkiscan\.io;/);
 assert.doesNotMatch(html,/eth_send|eth_requestAccounts|window\.ethereum|eth_sign|personal_sign|wallet_switchEthereumChain|sendRawTransaction|<script\s+src/);
});
