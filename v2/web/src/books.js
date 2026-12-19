import {TOKENS,ZERO,addressOf} from "./domain.js";

const quoteAssets=[TOKENS.USDT.address,TOKENS.WQKI.address];
export function cctFeeToken(a,b){
 return a===TOKENS.CCT.address&&quoteAssets.includes(b)?b:b===TOKENS.CCT.address&&quoteAssets.includes(a)?a:null;
}
export function settlementToken(a,b){
 try{a=addressOf(a);b=addressOf(b)}catch{return null}
 if(a===b||a===ZERO||b===ZERO)return null;
 return quoteAssets.find(t=>a===t||b===t)??null;
}
export function requireSettlement(a,b){
 const token=settlementToken(a,b);
 if(!token)throw Error("新挂单需包含 USDT 或 WQKI，且两种币不能相同");
 return token;
}
export function acrossBooks(mine,others){
 for(const x of others)if(mine.balance!==x.balance||mine.height!==x.height||mine.owner!==x.owner||mine.token!==x.token)
   throw Error("各合约订单读取不在同一区块，请刷新");
 if(!others.length)return sharedFunding(mine,null);
 return sharedFunding(mine,{...others[0],reserved:others.reduce((n,x)=>n+x.reserved,0n)});
}
export function sharedFunding(primary,other){
 if(!other)return {...primary,otherReserved:0n};
 if(primary.height!==other.height || primary.owner!==other.owner || primary.token!==other.token || primary.balance!==other.balance)
  throw Error("新旧订单读取不在同一区块，请刷新");
 const balance=primary.balance>other.reserved?primary.balance-other.reserved:0n;
 return {...primary,walletBalance:primary.balance,otherReserved:other.reserved,balance,
  free:balance>primary.reserved?balance-primary.reserved:0n};
}
