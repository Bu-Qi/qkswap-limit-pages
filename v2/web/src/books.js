import {TOKENS} from "./domain.js";

const quoteAssets=[TOKENS.USDT.address,TOKENS.WQKI.address];
export function cctFeeToken(a,b){
 return a===TOKENS.CCT.address&&quoteAssets.includes(b)?b:b===TOKENS.CCT.address&&quoteAssets.includes(a)?a:null;
}
export function sharedFunding(primary,other){
 if(!other)return {...primary,otherReserved:0n};
 if(primary.height!==other.height || primary.owner!==other.owner || primary.token!==other.token || primary.balance!==other.balance)
  throw Error("新旧订单读取不在同一区块，请刷新");
 const balance=primary.balance>other.reserved?primary.balance-other.reserved:0n;
 return {...primary,walletBalance:primary.balance,otherReserved:other.reserved,balance,
  free:balance>primary.reserved?balance-primary.reserved:0n};
}
