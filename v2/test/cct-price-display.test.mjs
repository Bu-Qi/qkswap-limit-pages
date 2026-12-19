import {test} from "node:test";
import assert from "node:assert/strict";
import {TOKENS,amountOf,ZERO,units} from "../web/src/domain.js";
import {quoteOrder,fixedTax} from "../web/src/pricing.js";
import {quoteView,cctPriceHint,priceGap} from "../web/src/quote-view.js";
const {CCT,USDT,WQKI,LUC}=TOKENS;
async function fixture(a,b,bps){
 const part=amountOf("10",a.decimals),rin=amountOf("500",a.decimals),rout=amountOf("75",b.decimals);
 const o={from:a,to:b,quoteFee:true,amountIn:part,minFill:part/2n,referrer:ZERO};
 return quoteOrder(o,{rin,rout,spot:0.15},(side,n)=>((side==="sell"?a:b)===CCT?
  bps==null?{unavailable:"需读取 CCT 转账税"}:fixedTax(n,bps,"CCT"):fixedTax(n)));
}
test("CCT sell compares average prices of the same quantity, and divides actual proceeds by the full debit",async()=>{
 assert.equal(priceGap(15000000n,10500000n,false),"低约 30%");
 const q=await fixture(CCT,USDT,3000n),html=quoteView(q);
 const [large,small]=q.lots;
 assert.equal(large.out,large.gross-large.fee);
 assert.match(html,/CCT 卖出税 30% · 池费 0.3% · 服务费 1%/);
 for(const l of [large,small]){
  const amount=units(l.out,6);
  assert(html.includes("预计到账 "+amount+" USDT ÷ 卖出 "+units(l.part,8)+" CCT"));
  const before=l.part*q.market.rout/(q.market.rin+l.part);
  assert(html.includes(priceGap(before,l.out,false)));
 }
 assert.doesNotMatch(html,/0\.0105 USDT/);
 assert.match(cctPriceHint(CCT,WQKI),/每枚至少要收到的 WQKI/);
 assert.match(quoteView(await fixture(CCT,WQKI,0n)),/WQKI ÷ 卖出 10 CCT/);
});
test("CCT buy uses USDT per CCT but retains CCT per WQKI for a WQKI order",async()=>{
 assert.equal(priceGap(11n,10n,true),"高约 10%");
 assert.equal(priceGap(10n,10n,false),"持平");
 assert.match(quoteView(await fixture(USDT,CCT,200n)),/支付 10 USDT ÷ 预计到账 [\d.]+ CCT/);
 assert.match(quoteView(await fixture(WQKI,CCT,200n)),/预计到账 [\d.]+ CCT ÷ 支付 10 WQKI/);
 assert.match(cctPriceHint(USDT,CCT),/最多愿意支付的 USDT/);
 assert.match(cctPriceHint(WQKI,CCT),/每 1 WQKI/);
});
test("no tax means no estimate or difference, and other markets never get a CCT hint",async()=>{
 const html=quoteView(await fixture(CCT,USDT,null));
 assert.match(html,/CCT 税率待核实/);assert.match(html,/未扣费价/);
 assert.doesNotMatch(html,/cctGap|cctMath|卖出税 0%/);
 const fake={...CCT,address:"0x1111111111111111111111111111111111111111"};
 for(const [a,b] of [[LUC,USDT],[USDT,LUC],[WQKI,USDT],[fake,USDT],[WQKI,fake]]){
  assert.equal(cctPriceHint(a,b),"");
  assert.doesNotMatch(quoteView(await fixture(a,b,3000n)),/CCT 扣费前后|cctGap|cctMath|价格怎么算|税率待核实/);
 }
});
