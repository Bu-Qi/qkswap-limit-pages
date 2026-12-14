import test from "node:test";
import assert from "node:assert/strict";
import {TOKENS,ZERO,amountOf,unitPrice} from "../web/src/domain.js";
import {fixedTax,quoteOrder} from "../web/src/pricing.js";
import {cctBeforeFeePrice,quoteView} from "../web/src/quote-view.js";
import {Desk} from "../web/src/demo.js";

const {CCT,USDT,WQKI}=TOKENS;
const market=(a,b)=>({rin:amountOf(a===CCT?"1000":"100",a.decimals),
 rout:amountOf(b===CCT?"1000":"100",b.decimals),spot:a===CCT?0.1:10});
const nominal=(a,b)=>({from:a,to:b,quoteFee:true,referrer:ZERO,
 amountIn:amountOf(a===CCT?"100":"10",a.decimals),minFill:amountOf(a===CCT?"20":"2",a.decimals)});
const demoTax=async(side,n)=>fixedTax(n,side==="sell"?300n:200n,"demo");

test("CCT fee-free quote uses full quantity and original reserves, with the same price direction as net",async()=>{
 for(const t of [USDT,WQKI]){
  for(const [a,b] of [[CCT,t],[t,CCT]]){
   const m=market(a,b),o=nominal(a,b);
   const q=await quoteOrder(o,m,demoTax);
   assert.equal(q.lots.length,2);
   for(const l of q.lots){
    const noFeeReceived=l.part*m.rout/(m.rin+l.part);
    const before=cctBeforeFeePrice(l.part,m,a,b);
    assert.equal(before,unitPrice(l.part,noFeeReceived,a,b));
    if(a===USDT)assert(Number(before)<Number(l.netPrice));
    else assert(Number(before)>Number(l.netPrice));
   }
   const html=quoteView(q);
   assert.match(html,/class="estimateRow netPrice"[^]*?<\/div><div class="estimateRow beforeFeePrice"><span>未扣费价<\/span><b>[^<]+<\/b><b>[^<]+<\/b>/);
   assert.match(html,/不含服务费、池内交易费或代币税，仍计入本笔的价格影响，不作为成交依据/);
  }
 }
});
test("the demo preview renders a CCT comparison; an unavailable tax does not fake a net price",async()=>{
 const d=new Desk(),a=CCT,b=USDT,o=nominal(a,b);
 const simulated=await d.preview(o,await d.market(a,b));
 assert.match(quoteView(simulated),/预计卖出净价[^]*未扣费价/);
 const unavailable=await quoteOrder(o,market(a,b),async()=>({unavailable:"CCT 税费读取失败"}));
 const html=quoteView(unavailable);
 assert.match(html,/预计卖出净价<\/span><b>—<\/b>/);
 assert.match(html,/未扣费价<\/span><b>0\.09090909<\/b>/);
 assert.match(html,/CCT 税费读取失败/);
});
test("non-CCT and spoofed CCT do not show the reference; dust prices are not fabricated",async()=>{
 const fake={...CCT,address:"0x1111111111111111111111111111111111111111"};
 for(const a of [WQKI,fake]){
  const b=USDT,m=market(a,b),o={...nominal(a,b),quoteFee:false};
  assert.equal(cctBeforeFeePrice(o.amountIn,m,a,b),null);
  const q=await quoteOrder(o,m,async(_,n)=>fixedTax(n));
  assert.doesNotMatch(quoteView(q),/未扣费价/);
 }
 assert.equal(cctBeforeFeePrice(1n,{rin:5n,rout:1n},CCT,USDT),null);
});
