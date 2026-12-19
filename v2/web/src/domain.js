import { formatUnits, getAddress, parseUnits } from "ethers";

export const CHAIN_ID = 20181205n;
export const FACTORY = "0x4cB5B19e8316743519072170886355B0e2C717cF";
export const ROUTER = "0x3c91FD5247B050A1536F24D012a17a618EEFbfCA";
export const RPC = "https://rpc2.qkiscan.io";
export const EXPLORER = "https://scan.qki.dev";
export const TOKENS = {
  WQKI: { address: "0x835F6dF988B6f51c9477D49e96aDBbc644ba97a2", symbol: "WQKI", decimals: 18 },
  USDT: { address: "0xDF0e293CC3c7bA051763FF6b026DA0853D446E38", symbol: "USDT", decimals: 6 },
  LUC: { address: getAddress("0x5c8426a122bf473a068e6d9dd5d2d624cbf958f9"), symbol: "LUC", decimals: 3 },
  CCT: { address: getAddress("0xe8377ecb0f32f0c16025d5cf360d6c9e2ea66adf"), symbol: "CCT", decimals: 8 }
};
export const ZERO="0x0000000000000000000000000000000000000000";
export const TREASURY="0xe3D2cc908CB0702A9e349F83c79A5bfb43df84Fa";
export const addressOf=v=>getAddress(v.trim());
export const short=a=>a.slice(0,6)+"…"+a.slice(-4);
export const units=(n,d)=>formatUnits(n,d).replace(/\.0+$/,"");
export const ceil=(a,b)=>(a+b-1n)/b;
// The order always spends tokenIn and requires minOut. Only the human
// price axis is reversed for USDT buys of these three verified assets.
const listed=new Set([TOKENS.WQKI,TOKENS.CCT,TOKENS.LUC].map(t=>t.address.toLowerCase()));
const usdt=TOKENS.USDT.address.toLowerCase();
export function pricePair(from,to) {
 const a=from.address.toLowerCase(),b=to.address.toLowerCase();
 const buy=a===usdt&&listed.has(b),sell=b===usdt&&listed.has(a);
 const base=buy?to:from,quote=buy?from:to;
 return {buy,sell,base,quote,unit:quote.symbol+" / "+base.symbol,
  side:buy?"最高买价":sell?"最低卖价":"净限价"};
}
// Keep all execution inputs in atomic units. A net quote can be copied into
// the form without rejecting the quoted output. Trigger prices round in the
// other direction so the displayed threshold stays on the executable side.
export function unitPrice(part,received,from,to,trigger=false) {
 const {buy,base,quote}=pricePair(from,to);
 const top=buy?part:received,bottom=buy?received:part;
 if(bottom<=0n)return null;
 const n=top*10n**BigInt(base.decimals+30),d=bottom*10n**BigInt(quote.decimals);
 return units(buy!==trigger?ceil(n,d):n/d,30);
}
export const priceOf=(o,a,b)=>unitPrice(o.amountIn,o.minOut,a,b);
export const chartPrice=(market,from,to)=>pricePair(from,to).buy?1/market.spot:market.spot;
export function readablePrice(v,compact=false) {
 if(v==null||v==="—")return "—";
 if(v.length<=(compact?8:13))return v;
 const n=Number(v);
 if(n<(compact?1e-5:1e-7)||n>=(compact?1e8:1e12))return n.toExponential(compact?4:7);
 return n.toLocaleString("en-US",{maximumSignificantDigits:compact?7:10,useGrouping:false});
}
export const missedLimit=(a,b)=>pricePair(a,b).buy?"实际买价高于上限":"实收低于限价";

const MAX=(1n<<128n)-1n;
export function amountOf(s,d) {
 if(!/^\d+(?:\.\d+)?$/.test(s) || s.length>90)throw Error("请输入有效的正数");
 let v;
 try{v=parseUnits(s,d)}catch{throw Error("小数位超过代币精度")}
 if(v<=0n || v>MAX)throw Error("数量超出有效范围");
 return v;
}
export function buildTerms({amount,price,from,to,maxParts,ref,maker,outputFee=false}) {
 if(from.address===to.address)throw Error("请选择两个不同代币");
 const quantity=amountOf(amount,from.decimals);
 if(!/^\d+(?:\.\d+)?$/.test(price)||price.length>65)throw Error("请填写净到账限价");
 const d=price.split(".")[1]?.length??0;
 if(d>30)throw Error("限价最多 30 位小数");
 const p=parseUnits(price,d),scale=10n**BigInt(d);
 if(!p)throw Error("限价必须大于 0");
 const {buy}=pricePair(from,to);
 // USDT budget / maximum price, or token quantity * minimum price.
 // Never round a reciprocal before applying the order size.
 const minOut=ceil(quantity*10n**BigInt(to.decimals)*(buy?scale:p),
  10n**BigInt(from.decimals)*(buy?p:scale));
 if(minOut<=0n || minOut>MAX)throw Error("最低到账量超出了有效范围");
 if(!Number.isInteger(maxParts)||maxParts<1||maxParts>50)throw Error("拆单上限应在 1 至 50 之间");
 let referrer;
 try{referrer=ref?addressOf(ref):ZERO}catch{throw Error("请检查邀请人地址")}
 if(maker && referrer===maker)throw Error("邀请人不能是下单钱包");
 const minFill=ceil(quantity,BigInt(maxParts));
 if(!outputFee&&minFill<(referrer===ZERO?100n:500n))throw Error("单笔太小，请增加数量或减少拆单笔数");
 return {maker,tokenIn:from.address,tokenOut:to.address,referrer,amountIn:quantity,minOut,minFill};
}
export function fees(o,part,remaining=o.amountIn){
 const sold=o.amountIn-remaining, end=sold+part;
 const fee=end/100n-sold/100n;
 const reward=o.referrer===ZERO?0n:end/500n-sold/500n;
 return {fee,reward,platform:fee-reward,net:part-fee};
}
export function quote(n,rin,rout){
 const m=n*997n;
 return rin>0n && rout>0n?m*rout/(rin*1000n+m):0n;
}
export function percent(part,whole){return Number(part*10000n/whole)/100}
export const unexpired=(o,now)=>o.remaining>0n && !o.cancelled && o.deadline>=now;
export function approvalSteps(old,required){return old>=required?[]:old?[0n,required]:[required]}
