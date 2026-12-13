import {amountOf,unexpired,approvalSteps} from "./domain.js";

const pos=x=>x>0n?x:0n;

// One allowance per owner, token and limit contract, shared by all prices,
// buy assets and partial fills. These are soft reservations, not an escrow.
export function coverage(orders,owner,token,at,balance,allowance){
 const active=orders.filter(o=>o.maker===owner && o.tokenIn===token && unexpired(o,at));
 const reserved=active.reduce((sum,o)=>sum+o.remaining,0n);
 return {owner,token,balance,allowance,reserved,count:active.length,
  free:pos(balance-reserved),unused:pos(allowance-reserved),shortfall:pos(reserved-allowance)};
}
export function planFunding(f,amount=0n,limit=null){
 const required=f.reserved+amount;
 if(amount<0n||required>f.balance)throw Error("扣除同币种挂单后余额不足，请减少卖出数量");
 const target=limit??required;
 if(target<required)throw Error("授权总额不能低于已有挂单余量加本次卖出量");
 if(target>f.balance)throw Error("授权总额不能超过当前钱包余额");
 const steps=approvalSteps(f.allowance,target);
 return {...f,amount,required,target,steps,custom:limit!=null};
}
export function reviewFunding(f,amount,asset,value=""){
 const cap=value.trim()?amountOf(value.trim(),asset.decimals):null;
 return planFunding(f,amount,cap);
}
// Validate again at signing time. A fill before a zero-reset can shrink
// both remaining orders and allowance. Never increase the confirmed cap.
export function recheck(f,review,afterReset=false){
 if(f.token!==review.token||f.owner!==review.owner)throw Error("钱包或卖出币种已变化，请重新检查");
 if(f.reserved+review.amount>review.required)throw Error("新增了同币种挂单，请重新确认授权总额");
 if(afterReset&&f.allowance!==0n)throw Error("旧授权未清零或已变化，请刷新");
 const p=planFunding(f,review.amount,review.custom?review.target:null);
 if(p.target>review.target||p.steps.length>review.steps.length)
  throw Error("授权状态已变化，请刷新后重新确认");
 return p;
}
