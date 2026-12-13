// QKSwap paper trading. All order, fill and balance calculations are integers.
// Prices are human quote coins per base coin, at a fixed 24-decimal scale.
export const SCALE=10n**24n;
const unit=d=>10n**BigInt(d);
export function parse(value,d=24){
 const s=String(value).trim();
 if(!/^\d+(\.\d+)?$/.test(s)||s.length>78||!Number.isInteger(d)||d<0||d>36)throw Error("请填写有效的十进制数字");
 const [a,b=""]=s.split(".");
 if(b.length>d)throw Error("最多可填 "+d+" 位小数");
 return BigInt(a+b.padEnd(d,"0"));
}
export function format(n,d=24){
 if(n<0n)return "-"+format(-n,d);
 if(!d)return String(n);
 const s=n.toString().padStart(d+1,"0");
 const tail=s.slice(-d).replace(/0+$/,"");
 return s.slice(0,-d)+(tail?"."+tail:"");
}
function root(x,n){
 const power=BigInt(n);
 if(x<2n)return x;
 let low=1n,high=1n<<BigInt(Math.ceil(x.toString(2).length/n)+1);
 while(high-low>1n){
  const mid=(high+low)/2n;
  if(mid**power<=x)low=mid;else high=mid;
 }
 return low;
}
export function levels(low,high,count,kind){
 if(!Number.isInteger(count)||count<2||count>50)throw Error("网格数量需为 2 至 50 的整数");
 if(low<=0n||high<=low||high>10n**54n)throw Error("请设置有效的价格上下限");
 if(!["linear","ratio"].includes(kind))throw Error("请选择网格类型");
 const result=[low],n=BigInt(count);
 for(let j=1;j<count;j++){
  const i=BigInt(j);
  result.push(kind==="linear"?low+(high-low)*i/n:root(low**(n-i)*high**i,count));
 }
 result.push(high);
 if(result.some((v,i)=>i&&result[i-1]>=v))throw Error("网格间距太小，请减少格数");
 return result;
}
// Keep both sides exactly equidistant from the actual starting price.
// Independently rounding the endpoints can flip the middle cell's inventory.
export function centered(price,width){
 if(!Number.isInteger(width)||width<=0||width>=100)throw Error("请检查区间宽度");
 const distance=price*BigInt(width)/100n;
 return {low:format(price-distance),high:format(price+distance)};
}
export function paperPool(base,quote,price,quoteReserve){
 if(price<=0n||quoteReserve<1n)throw Error("模拟价格或深度过低");
 const x=quoteReserve*unit(base.decimals)*SCALE/(unit(quote.decimals)*price);
 if(x<1n)throw Error("模拟池深度不足");
 return {base,quote,x,y:quoteReserve};
}
export function spot(p){
 if(!p||p.x<=0n||p.y<=0n)throw Error("池子暂无流动性");
 const v=p.y*unit(p.base.decimals)*SCALE/(p.x*unit(p.quote.decimals));
 if(!v||v>10n**54n)throw Error("池价超出模拟精度");
 return v;
}
export function move(p,price){
 if(price<=0n||price>10n**54n)throw Error("价格超出范围");
 const k=p.x*p.y;
 const x=root(k*unit(p.base.decimals)*SCALE/(price*unit(p.quote.decimals)),2);
 if(!x||! (k/x))throw Error("模拟池深度不足");
 return {...p,x,y:k/x};
}
const mark=(amount,p)=>amount*p.y/p.x;
export function start(pool,input){
 const px=spot(pool),count=Number(input.count);
 if(!/^\d+$/.test(String(input.count)))throw Error("格数需为 2 至 50 的整数");
 const bounds=levels(parse(input.low),parse(input.high),count,input.kind);
 if(px<=bounds[0]||px>=bounds[count])throw Error("启动价格需在网格上下限之间");
 const budget=parse(input.budget,pool.quote.decimals);
 if(budget<BigInt(count)||budget>2n**128n-1n)throw Error("请检查模拟资金和每格金额");
 const bps=k=>{
  const n=parse(input[k]||"0",2);
  if(n>=10000n)throw Error("费率应低于 100%");
  return n;
 };
 const cost={service:bps("service"),buy:bps("buyTax"),sell:bps("sellTax"),quote:bps("quoteTax"),gas:parse(input.gas||"0",pool.quote.decimals)};
 const lot=budget/BigInt(count);
 if(cost.gas>=lot)throw Error("单笔 Gas 折算额需小于每格金额");
 if(!["dual","cash"].includes(input.inventory))throw Error("请选择初始持仓");
 let held=0n;
 const cells=bounds.slice(0,-1).map((lo,i)=>{
  const holding=lo>=px&&input.inventory!=="cash";
  const qty=holding?lot*pool.x/pool.y:0n;
  if(holding&&(!qty||!mark(qty,pool)))throw Error("代币精度不足，请增加每格资金");
  const basis=mark(held+qty,pool)-mark(held,pool);
  held+=qty;
  return {i,lo,hi:bounds[i+1],qty,basis,armed:holding||px>=lo,fills:0};
 });
 const cash=budget-cells.reduce((v,c)=>v+c.basis,0n);
 const s={pool,origin:pool,initialCash:cash,initialHeld:held,bounds,cost,cells,cash,budget,lot,realized:0n,gas:0n,fees:0n,
  trades:[],n:0,ticks:0,lastBlock:pool.block??null,lastTime:pool.time??null,marks:[px]};
 if(cells.some(c=>!tradeQuote(s,c,pool).out))throw Error("每格金额过小或税费过高，预计无法到账");
 return s;
}
const fee=(v,bps)=>v*bps/10000n;
export function tradeQuote(s,c,pool=s.pool){
 const sell=c.qty>0n,pay=sell?c.qty:s.lot,cost=s.cost;
 const service=fee(pay,cost.service);
 const inputTax=fee(pay-service,sell?cost.sell:cost.quote);
 const credit=pay-service-inputTax;
 const rin=sell?pool.x:pool.y,rout=sell?pool.y:pool.x;
 const gross=credit*997n*rout/(rin*1000n+credit*997n);
 const outputTax=fee(gross,sell?cost.quote:cost.buy);
 const out=gross-outputTax;
 const base=sell?pay:out,quote=sell?out:pay;
 const lhs=quote*unit(pool.base.decimals)*SCALE,rhs=base*unit(pool.quote.decimals);
 const ok=out>0n&&(sell?lhs>=c.hi*rhs:lhs<=c.lo*rhs);
 const net=rhs?lhs/rhs:null;
 // The AMM fee is already embedded in gross. Never debit it a second time.
 const rawIn=service+inputTax+credit*3n/1000n;
 const feeValue=sell?mark(rawIn,pool)+outputTax:rawIn+mark(outputTax,pool);
 return {ok,sell,pay,out,gross,credit,service,inputTax,outputTax,feeValue,net};
}
export function account(s){
 const held=s.cells.reduce((v,c)=>v+c.qty,0n);
 const value=mark(held,s.pool);
 const total=s.cash+value-s.gas;
 const pnl=total-s.budget;
 const hold=s.initialCash+mark(s.initialHeld,s.pool);
 const floating=pnl-s.realized+s.gas;
 const cycles=s.cells.reduce((v,c)=>v+Math.floor(c.fills/2),0);
 return {held,value,total,pnl,holdPnl:hold-s.budget,excess:total-hold,floating,cycles,available:s.cash-s.lot*BigInt(s.cells.filter(c=>!c.qty).length)};
}
// An observation can fill each grid level at most once. Sells match from
// low to high and buys from high to low, with a shared pool for this tick.
export function advance(s,pool,time,history=false){
 if(pool.pair!==s.pool.pair||pool.base.address!==s.pool.base.address||pool.quote.address!==s.pool.quote.address||
    pool.base.decimals!==s.pool.base.decimals||pool.quote.decimals!==s.pool.quote.decimals)throw Error("交易对已改变");
 if(pool.block!=null&&s.lastBlock!=null&&pool.block<=s.lastBlock)return [];
 const px=spot(pool),fills=[],work={...pool};
 const sales=[],buys=[];
 for(const c of s.cells){
  if(!c.armed&&px>=c.lo)c.armed=true;
  if(!c.armed)continue;
  if(c.qty&&px>=c.hi)sales.push(c);
  if(!c.qty&&px<=c.lo)buys.push(c);
 }
 for(const c of [...sales,...buys.reverse()]){
  const q=tradeQuote(s,c,work);
  if(!q.ok)continue;
  const pnl=q.sell?q.out-c.basis:null;
  if(q.sell){
   s.cash+=q.out;s.realized+=pnl;c.qty=0n;c.basis=0n;
   work.x+=q.credit;work.y-=q.gross;
  }else{
   if(s.cash<q.pay)throw Error("模拟余额不足");
   s.cash-=q.pay;c.qty=q.out;c.basis=q.pay;
   work.y+=q.credit;work.x-=q.gross;
  }
  s.gas+=s.cost.gas;s.fees+=q.feeValue;c.fills++;s.n++;
  const tx={n:s.n,i:c.i,tick:s.ticks+1,time,block:pool.block??null,price:px,limit:q.sell?c.hi:c.lo,again:q.sell?c.lo:c.hi,
   pnl,gas:s.cost.gas,...q};
  fills.push(tx);s.trades.unshift(tx);
 }
 s.ticks++;s.pool=pool;s.lastBlock=pool.block??null;s.lastTime=time;
 s.marks.push(px);if(s.marks.length>(history?3601:120))s.marks.shift();
 if(s.trades.length>500)s.trades.length=500;
 return fills;
}
// Find an illustrative price which reaches the closest active level after
// modeled deductions. Only changes the explicitly selected sandbox.
export function nextPrice(s,up){
 const c=up?s.cells.find(c=>c.qty):s.cells.filter(c=>!c.qty&&c.armed).at(-1);
 if(!c){
  const dormant=s.cells.find(c=>!c.armed);
  if(up&&dormant)return dormant.lo*1001n/1000n;
  throw Error(up?"没有待卖出的格子":"没有待买入的格子");
 }
 let p=up?c.hi:c.lo;
 const now=spot(s.pool);
 if(up&&p<=now||!up&&p>=now)p=now;
 for(let i=0;i<250;i++){
  if(tradeQuote(s,c,move(s.origin,p)).ok)return p;
  p=up?p*101n/100n+1n:p*100n/101n;
  if(p<=0n)break;
 }
 throw Error("模拟深度或税率限制，无法触发该格");
}
export function pack(x){
 return JSON.stringify(x,(_,v)=>typeof v==="bigint"?{$gridInt:v.toString()}:v);
}
export function unpack(raw){
 return JSON.parse(raw,(_,v)=>v&&typeof v==="object"&&Object.hasOwn(v,"$gridInt")&&Object.keys(v).length===1&&/^-?\d+$/.test(v.$gridInt)?BigInt(v.$gridInt):v);
}
