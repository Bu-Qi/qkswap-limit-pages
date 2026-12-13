// Seconds since the Unix epoch. All supported intervals align to UTC+8.
export const periods=[300,900,3600,14400];
export const bucket=(time,step)=>Math.floor(time/step)*step;
const pad=n=>String(n).padStart(2,"0");
export function chinaTime(time,day=true){
 const d=new Date((time+28800)*1000);
 return (day?pad(d.getUTCMonth()+1)+"/"+pad(d.getUTCDate())+" ":"")+pad(d.getUTCHours())+":"+pad(d.getUTCMinutes());
}
// Sync updates the reserve price. Only Swap contributes turnover. A quiet
// interval keeps the previous reserve price, with no invented executions.
export function candles(tape,step,count=104){
 if(!periods.includes(step))throw Error("Unsupported interval");
 const last=bucket(tape.end,step);
 const start=Math.max(last-(count-1)*step,Math.ceil(tape.start/step)*step);
 const bars=[],events=tape.events;
 let prev=tape.seed??null,i=0;
 for(;i<events.length&&events[i].time<start;i++){
  if(events[i].price!==undefined)prev=events[i].price;
 }
 for(let time=start;time<=last;time+=step){
  let open=prev,high=prev,low=prev,close=prev,volume=0,swaps=0,updates=0;
  while(i<events.length&&events[i].time<time+step){
   const e=events[i++];
   if(e.time>tape.end)break;
   if(e.price!==undefined){
    if(e.price===null){open=high=low=close=null;continue}
    open??=e.price;high=Math.max(high??e.price,e.price);
    low=Math.min(low??e.price,e.price);close=e.price;updates++;
   }
   if(e.volume!=null){volume+=e.volume;swaps++}
  }
  if(close!=null)bars.push({time,open,high,low,close,volume,swaps,updates});
  else if(bars.length)bars.length=0; // A drained pool interrupts the time series.
  prev=close;
 }
 return bars;
}
export function priceText(n,digits=7){
 if(!Number.isFinite(n))return "—";
 if(!n)return "0";
 return n<1e-6||n>=1e9?n.toExponential(digits-1):String(Number(n.toPrecision(digits)));
}
export function volumeText(n){
 if(n>=1e9)return priceText(n/1e9,4)+"B";
 if(n>=1e6)return priceText(n/1e6,4)+"M";
 if(n>=1e4)return priceText(n/1e3,4)+"K";
 return priceText(n,5);
}
