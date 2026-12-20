import {ceil,units,TOKENS} from "./domain.js";

const periods=new Map([[3600,"1 小时"],[86400,"24 小时"],[604800,"7 天"],[2592000,"30 天"]]);
export function expiryInfo(value,seconds){
 const duration=Number(value),label=periods.get(duration);
 if(!label)throw Error("请重新选择有效期");
 const d=new Date((seconds+duration+8*3600)*1000);
 const n=k=>String(k).padStart(2,"0");
 return {duration,label,until:d.getUTCFullYear()+"/"+n(d.getUTCMonth()+1)+"/"+n(d.getUTCDate())+" "+n(d.getUTCHours())+":"+n(d.getUTCMinutes())};
}
export function timeLeft(seconds){
 if(seconds<0)return "已过期";
 if(seconds<60)return "不足 1 分钟";
 const d=Math.floor(seconds/86400),h=Math.floor(seconds%86400/3600),m=Math.floor(seconds%3600/60);
 return "剩 "+(d?d+"天"+h+"时":h?h+"时"+m+"分":m+"分钟");
}
// A shortcut writes a fixed limit once. Round in favour of the maker without
// passing the quote through Number or changing the original contract inputs.
export function priceOffset(raw,pct,buy){
 if(![1,3,5].includes(pct)||!/^\d+(?:\.\d{1,30})?$/.test(raw))throw Error("暂时没有可用的净价");
 const [a,b=""]=raw.split(".");
 const n=BigInt(a+b)*BigInt(100+(buy?-pct:pct));
 const places=b.length+2;
 const drop=Math.max(0,places-30,Math.min(places,n.toString().length-9));
 const scale=10n**BigInt(drop),v=buy?n/scale:ceil(n,scale);
 const result=units(v,places-drop);
 if(v<=0n||result.length>58)throw Error("超出限价精度，请手动填写");
 return result;
}
export function pairOptions(tokens){
 const rows=[];
 for(const quote of [TOKENS.USDT,TOKENS.WQKI]){
  for(const base of tokens){
   if(base.address===quote.address||base.address===TOKENS.USDT.address)continue;
   rows.push({base,quote});
  }
 }
 return rows;
}
export function samePair(a,b,x,y){
 return a.address===x.address&&b.address===y.address||a.address===y.address&&b.address===x.address;
}

