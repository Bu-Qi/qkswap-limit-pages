import {TOKENS,TREASURY} from "./domain.js";
import {fixedTax,manualTax,customToken,inputBreakdown,lotSizes} from "./pricing.js";

const {CCT,LUC}=TOKENS;
const cctVersion="0xffD054cA830E594A2BDdb06C1f17a821a9dc32F4";
const serviceTransfers=(o,f)=>[...(f.platform>0n&&o.maker!==TREASURY?[f.platform]:[]),...(f.reward>0n?[f.reward]:[])];

// LUC charges the sender on top of each transfer. Subtracting this from
// the pool credit would predict a fill that violates the maker debit check.
async function lucTax(read,o,side,sender,value,f){
 const amounts=side==="sell"?[value,...serviceTransfers(o,f)]:[value];
 const fees=await Promise.all(amounts.map(async n=>(await read(LUC.address,"transfer_fee",sender,n))[0]));
 const extra=fees.reduce((sum,x)=>sum+x,0n);
 return {cost:0n,extra,bps:0n,source:"LUC"};
}
export async function checkLucDebit(o,read){
 if(o.tokenIn!==LUC.address)return;
 const taxes=await Promise.all(lotSizes(o).map(part=>{
  const f=inputBreakdown(o,part);
  return lucTax(read,o,"sell",o.maker,f.net,f);
 }));
 if(taxes.every(t=>t.extra>0n))throw Error("LUC 会额外扣除卖方余额，本合约无法执行。已暂停授权和挂单。");
}
async function cctTax(read,o,m,side,sender,value,f){
 const get=(fn,...args)=>read(CCT.address,fn,...args);
 const one=async(fn,...args)=>(await get(fn,...args))[0];
 const [implementation,cost,bps,white,power,feePair]=await Promise.all([
  one("implementation"),one("transfer_fee",sender,value),one("transfer_fee",sender,10000n),
  one("whitelist",sender),one("power",sender),one("zeroPowerFeePair")
 ]);
 if(implementation.toLowerCase()!==cctVersion.toLowerCase()||bps>10000n||cost!==value*bps/10000n)
  return {source:"CCT",unavailable:"CCT 费率规则已有变化，暂不能可靠试算"};
 const dynamic=!white && power===0n;
 const base={cost,bps,source:"CCT",dynamic,linked:dynamic && feePair===m.pair};
 if(side==="buy"||bps===0n)return base;
 // Fees are paid to the treasury / referrer BEFORE the swap. If that
 // leg can itself initiate settlement, a single-transfer preview is unsafe.
 const [threshold,enabled]=await Promise.all([one("feeSettlementThreshold"),one("feeSettlementEnabled")]);
 if(!enabled)return base;
 const service=f.outputFee?[]:serviceTransfers(o,f);
 if(service.some(v=>v*bps/10000n>=threshold))
  return {...base,settling:true,unavailable:"分账也可能触发 CCT 税费结算，请以合约试算为准"};
 if(cost<threshold)return base;
 const [addIn,takeOut]=await get("previewSellFeeReserves",sender,m.pair,value);
 return {...base,addIn,takeOut,settling:addIn>0n||takeOut>0n||feePair===m.pair};
}

// Exact addresses only. A custom token calling itself CCT must never
// inherit the trusted adapter. A blank custom rate has no implied default.
export function liveTax(o,m,read,manual={}){
 return async (side,value,f)=>{
  const selling=side==="sell",asset=selling?o.from:o.to;
  if(customToken(asset))return manualTax(value,manual[side]);
  if(asset.address!==CCT.address&&asset.address!==LUC.address)return fixedTax(value);
  const sender=selling?o.maker:m.pair;
  if(!sender)return {unavailable:"连接钱包后可按卖出地址查询转账税"};
  try{
   return asset.address===CCT.address?await cctTax(read,o,m,side,sender,value,f):await lucTax(read,o,side,sender,value,f);
  }catch{
   return {unavailable:asset.symbol+" 税费读取失败，暂不提供参考净价"};
  }
 };
}
