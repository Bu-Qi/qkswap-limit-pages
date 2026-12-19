import {test} from "node:test";
import assert from "node:assert/strict";
import {coverage,planFunding,reviewFunding,recheck,maximumFunding,MAX_ALLOWANCE} from "../web/src/funding.js";
import {referencePools,feeEstimates} from "../web/src/fee-values.js";
import {TOKENS,buildTerms,amountOf} from "../web/src/domain.js";
import {Desk} from "../web/src/demo.js";
const {WQKI,USDT,LUC,CCT}=TOKENS;
const pending={maker:"A",tokenIn:WQKI.address,tokenOut:USDT.address,deadline:100,amountIn:900n,remaining:20n};
const funds=(allowance=20n,balance=100n)=>coverage([pending],"A",WQKI.address,90,balance,allowance);
test("maximum is uint256, not the current balance, and is unnecessary when already covered",()=>{
 const f={...funds(0n),book:"live"};
 assert.equal(MAX_ALLOWANCE,BigInt("0x"+"f".repeat(64)));
 const p=maximumFunding(f,80n);
 assert.deepEqual(p.steps,[MAX_ALLOWANCE]);
 assert.equal(p.required,100n);
 assert.throws(()=>maximumFunding(f,81n),/余额不足/);
 assert.throws(()=>maximumFunding(f,0n),/新挂单/);
 assert.throws(()=>maximumFunding(funds(),20n),/授权合约/);
 assert.equal(planFunding(f).target,20n);
 for(const allowance of [100n,MAX_ALLOWANCE-1n,MAX_ALLOWANCE]){
  const covered={...f,allowance};
  assert.deepEqual(maximumFunding(covered,80n).steps,[]);
  assert.deepEqual(recheck(covered,p).steps,[]);
 }
});
test("a maximum approval is rechecked after zeroing and remains bound to the user, token and book",()=>{
 const f={...funds(),book:"live"},m=maximumFunding(f,30n);
 assert.deepEqual(m.steps,[0n,MAX_ALLOWANCE]);
 const cleared={...f,allowance:0n};
 assert.deepEqual(recheck(cleared,m,true).steps,[MAX_ALLOWANCE]);
 assert.throws(()=>recheck(f,m,true),/清零/);
 assert.throws(()=>recheck({...cleared,book:"other"},m),/合约/);
 assert.throws(()=>recheck({...cleared,owner:"other"},m),/钱包/);
 assert.throws(()=>recheck({...cleared,token:USDT.address},m),/币种/);
 assert.throws(()=>recheck({...cleared,reserved:25n},m),/新增/);
 assert.throws(()=>recheck({...cleared,balance:40n},m),/余额不足/);
 assert.throws(()=>recheck(cleared,{...m,target:55n}),/最大授权/);
 assert.equal(recheck(cleared,planFunding(f,30n),true).target,50n);
});
test("reserves just the maker's active remainder across all buy tokens, including the deadline block",()=>{
 const all=[pending,{...pending,tokenOut:CCT.address,remaining:30n},{...pending,deadline:89},{...pending,deadline:90,remaining:1n},
  {...pending,cancelled:true},{...pending,maker:"B"},{...pending,tokenIn:LUC.address},{...pending,remaining:0n}];
 const f=coverage(all,"A",WQKI.address,90,100n,70n);
 assert.equal(f.reserved,51n);assert.equal(f.count,3);assert.equal(f.unused,19n);assert.equal(f.free,49n);
 assert.throws(()=>planFunding(f,50n),/余额不足/);
 assert.deepEqual(planFunding(f,19n).steps,[]);
 assert.deepEqual(planFunding(f,20n).steps,[0n,71n]);
 assert.deepEqual(planFunding(f,49n).steps,[0n,100n]);
});
test("explicit finite allowance, no silent expansion, and residual allowance is reused",()=>{
 const f=funds(),unit={decimals:0};
 assert.deepEqual(reviewFunding(f,30n,unit).steps,[0n,50n]);
 assert.deepEqual(reviewFunding(f,30n,unit,"90").steps,[0n,90n]);
 assert.throws(()=>reviewFunding(f,30n,unit,"49"),/不能低于/);
 assert.throws(()=>reviewFunding(f,30n,unit,"101"),/不能超过/);
 assert.throws(()=>reviewFunding(f,30n,unit,"1e6"));
 assert.deepEqual(planFunding(funds(80n),30n).steps,[]);
 assert.deepEqual(planFunding(funds(0n),30n).steps,[50n]);
 assert.deepEqual(planFunding(funds(0n)).steps,[20n]);
 assert.equal(funds(1n,10n).free,0n);
});
test("a concurrent fill reduces automatic approval and new orders cannot enlarge the confirmed cap",()=>{
 const f=funds(),review=planFunding(f,30n);
 const less={...f,allowance:0n,reserved:12n,balance:92n};
 assert.deepEqual(recheck(less,review,true).steps,[42n]);
 assert.throws(()=>recheck({...less,allowance:5n},review,true),/清零/);
 assert.throws(()=>recheck({...less,reserved:21n},review,true),/新增/);
 assert.throws(()=>recheck({...less,balance:41n},review,true),/余额不足/);
 assert.throws(()=>recheck({...less,owner:"B"},review),/钱包/);
 assert.throws(()=>recheck({...less,token:USDT.address},review),/币种/);
 assert.throws(()=>recheck(less,planFunding(funds(60n),30n)),/授权状态/);
});
test("demo open orders share a finite budget, cancel frees the unfilled amount without moving assets",async()=>{
 const d=new Desk(),asset=WQKI;
 const boot=await d.funding(asset);
 const qty=n=>amountOf(n,18);
 assert.equal(boot.reserved,qty("600"));
 const place=async(price,to,plan)=>{
  const o=buildTerms({maker:d.account,from:asset,to,amount:"100",price,maxParts:5});
  return d.place(o,asset,to,3600,()=>{},plan);
 };
 const one=await place("1",USDT,reviewFunding(boot,qty("100"),asset,"1000"));
 await place("2",LUC);
 const f=await d.funding(asset);
 assert.equal(f.reserved,qty("800"));assert.equal(f.allowance,qty("1000"));assert.equal(f.count,3);
 await d.cancel(one);
 assert.equal((await d.funding(asset)).reserved,qty("700"));assert.equal(await d.balance(asset),boot.balance);
 assert.equal((await d.funding(asset)).allowance,qty("1000"));
});
test("indicative service-fee conversions are direct, same-block, decimal-aware and never guessed",async()=>{
 const calls=[];
 const market={rin:10n**18n,rout:2450000n,block:"0x55"};
 const rest=await referencePools(WQKI,USDT,market,async(a,b,h)=>{
  calls.push([a.address,b.address,h]);throw Error("no direct pair");
 });
 assert.deepEqual(calls,[[WQKI.address,LUC.address,"0x55"]]);
 assert.deepEqual(feeEstimates(2n*10n**17n,rest).map(r=>r.value),["0.49","暂无直连报价"]);
 const other=await referencePools(CCT,USDT,{rin:10n**8n,rout:12000n,block:"0x10"},
  async()=>({rin:1n,rout:1n,block:"0x11"}));
 assert.deepEqual(feeEstimates(10n**8n,other).map(r=>r.value),["暂无直连报价","0.012","暂无直连报价"]);
});
