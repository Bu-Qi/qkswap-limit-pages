import {TOKENS,buildTerms,amountOf,ceil,unexpired,units,chartPrice} from "./domain.js";
import {fixedTax,quoteOrder,quoteLot} from "./pricing.js";
import {coverage,planFunding,recheck} from "./funding.js";
import {findPart} from "../../lib/search.mjs";
export const demo=true;
export const demoRef="0x1111111111111111111111111111111111111111";
const me="0x2222222222222222222222222222222222222222";
const {WQKI,USDT,CCT,LUC}=TOKENS;
const price={WQKI:0.02468,USDT:1,CCT:0.00684,LUC:0.0195};
// Synthetic demo rates, never imported by the live wallet adapter.
const rate=(asset,side)=>asset.address===CCT.address?(side==="sell"?500n:200n):0n;
const demoTax=o=>(side,value)=>{
 const asset=side==="sell"?o.from:o.to;
 return fixedTax(value,rate(asset,side),[CCT,LUC].includes(asset)?"demo":"plain");
};
const now=()=>Math.floor(Date.now()/1000);
export class Desk {
 constructor(){
  this.account=me;this.tokens=Object.values(TOKENS);this.orders=[];this.rewards=[];
  this.balances=new Map([[WQKI.address,amountOf("12500",18)],[USDT.address,amountOf("3600",6)],[CCT.address,amountOf("25000",8)],[LUC.address,amountOf("15900",3)]]);
  this.pools=new Map();this.seq=0;
  const seed=buildTerms({from:WQKI,to:USDT,amount:"1000",price:"0.025",ref:demoRef,maker:me,maxParts:5});
  this.orders.push({...seed,remaining:600n*10n**18n,id:"演示 001",deadline:now()+86400,received:10080000n,from:WQKI,to:USDT,created:now()-1440,
    fills:[{part:400n*10n**18n,out:10080000n,fee:4n*10n**18n,reward:8n*10n**17n,at:now()-684}]});
  this.seq=1;this.allowances=new Map([[WQKI.address,this.orders[0].remaining]]);
 }
 async sync(){}
 async connect(){return me}
 async balance(t){return this.balances.get(t.address)??0n}
 pool(a,b){
  const key=[a.address,b.address].sort().join(":");
  if(!this.pools.has(key)){
   const sides={};
   for (const t of [a,b])sides[t.address]=amountOf((24680/price[t.symbol]).toFixed(Math.min(6,t.decimals)),t.decimals);
   this.pools.set(key,sides);
  }
  return this.pools.get(key);
 }
 async market(a,b){
  const p=this.pool(a,b),rin=p[a.address],rout=p[b.address];
  return {rin,rout,spot:Number(units(rout,b.decimals))/Number(units(rin,a.decimals))};
 }
 // A deterministic, clearly labelled offline market, absent from live builds.
 async history(m,a,b,step,emit){
  const end=now(),spot=chartPrice(m,a,b),events=[];
  let seed=56073+step;
  const random=()=>{seed=seed*16807%2147483647;return seed/2147483647};
  const n=96*6,scale=.007*(step/900)**.23;
  let price=spot;
  for(let i=0;i<n;i++){
   const time=end-Math.floor(step*i/6);
   events.push({time,price,volume:2+random()**4*83});
   price*=1+scale*((random()-.51)*.74+Math.sin(i*.068)*.07);
  }
  emit({start:end-96*step,end,events:events.reverse()});
 }
 preview(o,market) {return quoteOrder(o,market,demoTax(o))}
 async funding(t){
  return coverage(this.orders,me,t.address,now(),await this.balance(t),this.allowances.get(t.address)??0n);
 }
 async restore(asset,review){
  const plan=recheck(await this.funding(asset),review);
  if(plan.steps.length)this.allowances.set(asset.address,plan.target);
 }
 async place(terms,from,to,duration,report,review){
  const f=await this.funding(from);
  const plan=review?recheck(f,review):planFunding(f,terms.amountIn);
  if(plan.steps.length)this.allowances.set(from.address,plan.target);
  const o={...terms,remaining:terms.amountIn,id:"演示 "+String(++this.seq).padStart(3,"0"),from,to,created:now(),deadline:now()+duration,received:0n,fills:[]};
  this.orders.unshift(o);
  return o;
 }
 async cancel(o){o.cancelled=true}
 async match(o,scenario){
  if(!unexpired(o,now()))throw Error("该订单已结束");
  const a=o.from,b=o.to, p=this.pool(a,b),remaining=o.remaining;
  const balance=await this.balance(a),allowance=this.allowances.get(a.address)??0n;
  const available=balance<allowance?balance:allowance;
  if(scenario==="thin" || scenario==="full"){
   // Set spot just high enough to allow a share or the full remainder at the user's net limit.
   const depth=scenario==="thin"?remaining*30n:remaining*500n;
   p[a.address]=depth;
   p[b.address]=ceil(depth*o.minOut*(scenario==="thin"?10280n:10350n)*10000n,
    o.amountIn*(10000n-rate(a,"sell"))*(10000n-rate(b,"buy")));
  }
  const sim=x=>quoteLot(o,{rin:p[a.address],rout:p[b.address]},x,demoTax(o));
  const result=await findPart(remaining,o.minFill,available,async x=>{
   const lot=await sim(x);
   return lot.meets?lot.out:0n;
  });
  if(!result)return null;
  const {size:part,received:out}=result;
  const {credit,gross,fee,reward}=await sim(part);
  p[a.address]+=credit;p[b.address]-=gross;
  o.remaining-=part;o.received+=out;
  o.fills.push({at:now(),part,out,fee,reward});
  this.allowances.set(a.address,allowance-part);
  this.balances.set(a.address,balance-part);this.balances.set(b.address,(await this.balance(b))+out);
  return {part,out,fee,reward};
 }
}

