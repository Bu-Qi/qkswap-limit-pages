import {cctLimitPool,quoteBaseForNet} from "./cct-limit.js";
import {requireSettlement} from "./books.js";
import {TOKENS,ZERO,fees,quote,ceil,unitPrice} from "./domain.js";

export const customToken=t=>!Object.values(TOKENS).some(x=>x.address===t.address);
export function parseTax(s) {
 if(s==null || s.trim()==="")return null;
 if(!/^\d{1,2}(?:\.\d{1,2})?$/.test(s.trim()))throw Error("税率请填 0 至 99.99，最多两位小数");
 const [a,b=""]=s.trim().split(".");
 return BigInt(a)*100n+BigInt(b.padEnd(2,"0"));
}
export function fixedTax(value,bps=0n,source="plain"){
 if(bps<0n||bps>=10000n)throw Error("税率超出可估算范围");
 return {cost:value*bps/10000n,bps,source};
}
export function manualTax(value,rate){
 const bps=parseTax(rate);
 return bps===null?{source:"unknown",unknown:true}:fixedTax(value,bps,"manual");
}
export function lotSizes(o) {
 const rem=o.remaining??o.amountIn;
 return rem>=o.minFill*2n?[rem,o.minFill]:[rem];
}
// Minimum gross output for gross - floor(gross*bps/10000) >= required.
export function grossNeeded(required,bps) {
 if(required<=0n||bps==null||bps<0n||bps>=10000n)return null;
 return (required-1n)*10000n/(10000n-bps)+1n;
}
export function requiredReserve(required,credit,rin,bps=0n) {
 const gross=grossNeeded(required,bps);
 if(!gross||credit<=0n||rin<=0n)return null;
 const adjusted=credit*997n;
 return ceil(gross*(rin*1000n+adjusted),adjusted);
}
export function quoteFee(base,referrer=ZERO,carry=0n){
 const referred=!!referrer&&referrer!==ZERO;
 const sum=base+carry;
 const fee=sum/100n-carry/100n;
 const reward=referred?sum/500n:0n;
 return {fee,reward,platform:fee-reward,valid:base>=(referred?500n:100n)};
}
export function inputBreakdown(o,part) {
 const rem=o.remaining??o.amountIn;
 const outputFee=o.quoteFee&&requireSettlement(o.from.address,o.to.address)===o.to.address;
 const asset=o.quoteFee?(outputFee?o.to:o.from):o.from;
 const f=!o.quoteFee?fees(o,part,rem):outputFee?{net:part,fee:null,outputFee}:
  {...quoteFee(part,o.referrer,o.feeCarry),net:part-quoteFee(part,o.referrer,o.feeCarry).fee};
 return {...f,feeAsset:asset,part,required:o.minOut?ceil(o.minOut*part,o.amountIn):null};
}

export async function quoteLot(o,m,part,tax) {
 const f=inputBreakdown(o,part);
 const input=await tax("sell",f.net,f);
 const base={...f,input};
 if(input.unknown||input.extra||input.unavailable)return base;
 if(f.valid===false)return {...base,input:{...input,unavailable:"金额低于合约最小计费单位"}};
 if(input.cost<0n||input.cost>f.net)throw Error("卖出税异常");
 const credit=f.net-input.cost;
 const rin=m.rin+(input.addIn??0n),rout=m.rout-(input.takeOut??0n);
 if(rin<=0n||rout<=0n)throw Error("交易池储备异常");
 const gross=quote(credit,rin,rout);
 const output=await tax("buy",gross,f);
 const data={...base,credit,gross,output};
 if(output.unknown||output.extra||output.unavailable)return data;
 if(output.cost<0n||output.cost>gross)throw Error("买入税异常");
 const creditOut=gross-output.cost;
 const outputFees=f.outputFee?quoteFee(creditOut,o.referrer,o.feeCarry):null;
 if(outputFees&&!outputFees.valid)return {...data,output:{...output,unavailable:"预计到账低于合约最小计费单位"}};
 const out=creditOut-(outputFees?.fee??0n);
 // Never extrapolate a moving tax on the price-setting pair or a settlement
 // that changes that pair. We can still show the estimate at this block.
 const sensitive=input.linked||output.linked||input.settling||output.settling;
 // For fixed-tax quote-output sales, undo the settlement fee before solving
 // for the displayed reserve. CCT has its own tax-aware pool reference.
 const fixedOutput=f.outputFee && f.required && o.from.address!==TOKENS.CCT.address &&
  !input.dynamic&&!output.dynamic&&!input.addIn&&!input.takeOut;
 const wanted=!f.outputFee?f.required:fixedOutput?
  quoteBaseForNet(f.required,o.feeCarry??0n,!!o.referrer&&o.referrer!==ZERO):null;
 const threshold=!sensitive && wanted && output.bps!=null
  ? requiredReserve(wanted,credit,rin,output.bps):null;
 const target=threshold&&threshold<(1n<<112n)?threshold:null;
 return {...data,...outputFees,out,netPrice:unitPrice(part,out,o.from,o.to),
  meets:f.required!=null && out>=f.required,
  trigger:target?unitPrice(m.rin,target,o.from,o.to,true):null};
}

export async function quoteOrder(o,m,tax){
 const lots=await Promise.all(lotSizes(o).map(part=>quoteLot(o,m,part,tax)));
 for(const l of lots)l.limitPool=cctLimitPool(o,m,l);
 const legs=lots.flatMap(l=>[l.input,l.output]).filter(Boolean);
 return {lots,market:m,from:o.from,to:o.to,
  unknown:legs.some(x=>x.unknown),manual:legs.some(x=>x.source==="manual"),
  extra:legs.some(x=>x.extra),linked:legs.some(x=>x.linked),
  settling:legs.some(x=>x.settling),unavailable:legs.find(x=>x.unavailable)?.unavailable,
  dynamic:legs.some(x=>x.dynamic)};
}
