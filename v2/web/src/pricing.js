import {TOKENS,fees,quote,ceil,units} from "./domain.js";

// All decisions use amounts in atomic units. Round down when copying a spot
// estimate into the limit field, up when presenting the required pool price.
export function unitPrice(part,received,from,to,up=false) {
 const n=received*10n**BigInt(from.decimals+30);
 const d=part*10n**BigInt(to.decimals);
 return units(up?ceil(n,d):n/d,30);
}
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
export function inputBreakdown(o,part) {
 const rem=o.remaining??o.amountIn;
 const f=fees(o,part,rem);
 return {...f,part,required:o.minOut?ceil(o.minOut*part,o.amountIn):null};
}

export async function quoteLot(o,m,part,tax) {
 const f=inputBreakdown(o,part);
 const input=await tax("sell",f.net,f);
 const base={...f,input};
 if(input.unknown||input.extra||input.unavailable)return base;
 if(input.cost<0n||input.cost>f.net)throw Error("卖出税异常");
 const credit=f.net-input.cost;
 const rin=m.rin+(input.addIn??0n),rout=m.rout-(input.takeOut??0n);
 if(rin<=0n||rout<=0n)throw Error("交易池储备异常");
 const gross=quote(credit,rin,rout);
 const output=await tax("buy",gross,f);
 const data={...base,credit,gross,output};
 if(output.unknown||output.extra||output.unavailable)return data;
 if(output.cost<0n||output.cost>gross)throw Error("买入税异常");
 const out=gross-output.cost;
 // Never extrapolate a moving tax on the price-setting pair or a settlement
 // that changes that pair. We can still show the estimate at this block.
 const sensitive=input.linked||output.linked||input.settling||output.settling;
 const target=!sensitive && f.required && output.bps!=null
  ? requiredReserve(f.required,credit,rin,output.bps):null;
 return {...data,out,netPrice:unitPrice(part,out,o.from,o.to),
  meets:f.required!=null && out>=f.required,
  trigger:target?unitPrice(m.rin,target,o.from,o.to,true):null};
}

export async function quoteOrder(o,m,tax){
 const lots=await Promise.all(lotSizes(o).map(part=>quoteLot(o,m,part,tax)));
 const legs=lots.flatMap(l=>[l.input,l.output]).filter(Boolean);
 return {lots,market:m,from:o.from,to:o.to,
  unknown:legs.some(x=>x.unknown),manual:legs.some(x=>x.source==="manual"),
  extra:legs.some(x=>x.extra),linked:legs.some(x=>x.linked),
  settling:legs.some(x=>x.settling),unavailable:legs.find(x=>x.unavailable)?.unavailable,
  dynamic:legs.some(x=>x.dynamic)};
}
