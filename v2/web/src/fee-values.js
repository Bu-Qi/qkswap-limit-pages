import {TOKENS,units} from "./domain.js";
const coins=[TOKENS.WQKI,TOKENS.USDT,TOKENS.LUC];
export function referencePools(asset,other,market,read){
 // Only direct pairs at the same block. Cache reads across amount edits.
 return Promise.all(coins.filter(t=>t.address!==asset.address).map(async t=>{
  try{
   const pool=t.address===other.address?market:await read(asset,t,market.block);
   if(pool.block!==market.block || !pool.rin || !pool.rout || pool.rin<=0n || pool.rout<=0n)throw Error();
   return {asset:t,rin:pool.rin,rout:pool.rout};
  }catch{return {asset:t}}
 }));
}
export function feeEstimates(fee,pools){
 return pools.map(({asset,rin,rout})=>{
  if(!rin||!rout)return {asset,value:"暂无直连报价"};
  const scaled=fee*rout/ rin;
  if(fee>0n&&scaled===0n)return {asset,value:"< "+units(1n,asset.decimals)};
  const v=units(scaled,asset.decimals);
  return {asset,value:v.length>14?Number(v).toPrecision(7):v};
 });
}
