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
const MAX=(1n<<128n)-1n;
export function amountOf(s,d) {
 if(!/^\d+(?:\.\d+)?$/.test(s) || s.length>90)throw Error("请输入有效的正数");
 let v;
 try{v=parseUnits(s,d)}catch{throw Error("小数位超过代币精度")}
 if(v<=0n || v>MAX)throw Error("数量超出有效范围");
 return v;
}
export function buildTerms({amount,price,from,to,maxParts,ref,maker}) {
 if(from.address===to.address)throw Error("请选择两个不同代币");
 const quantity=amountOf(amount,from.decimals);
 if(!/^\d+(?:\.\d+)?$/.test(price)||price.length>65)throw Error("请填写净到账限价");
 const d=price.split(".")[1]?.length??0;
 if(d>30)throw Error("限价最多 30 位小数");
 const minOut=ceil(quantity*parseUnits(price,d)*10n**BigInt(to.decimals),10n**BigInt(d+from.decimals));
 if(minOut<=0n || minOut>MAX)throw Error("最低到账量超出了有效范围");
 if(!Number.isInteger(maxParts)||maxParts<1||maxParts>50)throw Error("拆单上限应在 1 至 50 之间");
 let referrer;
 try{referrer=ref?addressOf(ref):ZERO}catch{throw Error("请检查邀请人地址")}
 if(maker && referrer===maker)throw Error("邀请人不能是下单钱包");
 const minFill=ceil(quantity,BigInt(maxParts));
 if(minFill<(referrer===ZERO?100n:500n))throw Error("单笔太小，请增加数量或减少拆单笔数");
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
export const priceOf=(o,a,b)=>units(o.minOut*10n**BigInt(a.decimals+30)/(o.amountIn*10n**BigInt(b.decimals)),30);
export const unexpired=(o,now)=>o.remaining>0n && !o.cancelled && o.deadline>=now;
export function approvalSteps(old,required){return old>=required?[]:old?[0n,required]:[required]}

