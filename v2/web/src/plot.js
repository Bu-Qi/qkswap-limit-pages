import {priceText,chinaTime,volumeText} from "./candles.js";

const up="#46dfb2",down="#ff7885",gray="#7e96ac",amber="#ffc16f";
const px=n=>Math.round(n*10)/10;
const color=b=>!b.updates?gray:b.close>b.open?up:b.close<b.open?down:"#9db3c8";
const line=(x,y,x2,y2,c,dash="")=>'<path d="M'+px(x)+' '+px(y)+'L'+px(x2)+' '+px(y2)+'" stroke="'+c+'" stroke-width="1" stroke-dasharray="'+dash+'"/>';
const rect=(x,y,w,h,c,r=0)=>'<rect x="'+px(x)+'" y="'+px(y)+'" width="'+px(w)+'" height="'+px(h)+'" rx="'+r+'" fill="'+c+'"/>';
const label=(x,y,value,c=gray,anchor="start",weight=400)=>'<text x="'+px(x)+'" y="'+px(y)+'" fill="'+c+'" text-anchor="'+anchor+'" font-weight="'+weight+'">'+value+'</text>';
const clamp=(x,min,max)=>Math.max(min,Math.min(x,max));
export function sparkline(bars){
 const values=bars.map(b=>b.close);
 if(values.length<2)return '<use href="#chartMark" x="35" width="24" height="24"/>';
 const low=Math.min(...values),high=Math.max(...values);
 const points=values.map((p,i)=>px(60*i/(values.length-1)+2)+","+px(24-20*(p-low)/(high-low||1))).join(" ");
 return '<polyline stroke="'+(values.at(-1)>=values[0]?up:down)+'" stroke-width="1.7" fill="none" points="'+points+'"/>';
}
export function plot(bars,width,height,step,trend,trigger,current){
 const small=width<475,axis=small?63:77,x0=2,x1=width-axis,top=14;
 const base=height-23,vh=Math.round((height-42)*.18),bottom=base-vh-13;
 const dx=(x1-x0)/bars.length,body=clamp(dx*.68,1.1,15);
 const last=bars.at(-1),closing=last.close;
 const hi=Math.max(...bars.map(b=>trend?b.close:b.high));
 const lo=Math.min(...bars.map(b=>trend?b.close:b.low));
 // Avoid crushing a narrow market to a flat line for a distant target.
 const range=Math.max(hi-lo,closing*.003);
 const mark=current&&trigger>0&&trigger>=lo-range*.45&&trigger<=hi+range*.45;
 const ceiling=mark?Math.max(hi,trigger):hi,floor=mark?Math.min(lo,trigger):lo;
 const margin=Math.max((ceiling-floor)*.15,closing*.0015);
 const low=Math.max(0,floor-margin),high=ceiling+margin;
 const x=i=>x0+dx*(i+.5),y=v=>top+(high-v)*(bottom-top)/(high-low);
 const maxVol=Math.max(0,...bars.map(b=>b.volume));
 const fmt=v=>priceText(v,small?6:7);
 const scale=(v,item)=>'<g data-y="'+px(y(v))+'">'+item+'</g>';
 const tag=(n,bg,fg)=>rect(x1+3,y(n)-10,axis-4,20,bg,4)+label(x1+axis/2+1,y(n)+3.8,fmt(n),fg,"middle",600);
 let s='<svg viewBox="0 0 '+width+' '+height+'" aria-hidden="true">';
 const ticks=height>=330?5:height>=230?4:3;
 for(let i=0;i<=ticks;i++){
  const v=high-i*(high-low)/ticks;
  s+=line(x0,y(v),x1,y(v),"#263644","3 4");
  if(Math.abs(y(v)-y(closing))>17&&(!mark||Math.abs(y(v)-y(trigger))>17))
   s+=scale(v,label(width-3,y(v)+4,fmt(v),"#8da2b6","end"));
 }
 const cols=Math.max(1,Math.min(bars.length-1,small?(width<315||step===3600?2:3):Math.min(7,Math.floor(x1/120))));
 for(let i=0;i<=cols;i++){
  if(bars.length===1&&i)break;
  const j=Math.round(i*(bars.length-1)/cols),xx=x(j);
  const time=chinaTime(bars[j].time,true);
  const stamp=step>=14400?time.slice(0,5):step>=3600&&(!small||!i||i===cols)?time:time.slice(6);
  s+=line(xx,top,xx,base,"#1e2e3b","2 5");
  s+=label(!i?x0:i===cols?x1:xx,height-5,stamp,"#8ea3b7",!i?"start":i===cols?"end":"middle");
 }
 s+=line(x0,bottom+6,x1,bottom+6,"#293846");
 if(maxVol)s+=label(width-3,base-vh+9,volumeText(maxVol),"#8398ad","end");
 let path="";
 for(const [i,b] of bars.entries()){
  const c=color(b),xx=x(i),yy=y(b.close);
  if(b.volume>0){
   const h=Math.max(1,vh*b.volume/maxVol);
   s+='<g class="volumeBar" opacity=".56">'+rect(xx-body/2,base-h,body,h,c,.6)+'</g>';
  }
  if(trend){path+=(i?"L":"M")+px(xx)+" "+px(yy);continue}
  const thin=Math.abs(y(b.open)-yy)<1.4;
  s+='<g class="'+(b.updates?"candle":"quiet")+'">';
  if(b.high>b.low)s+=line(xx,y(b.high),xx,y(b.low),c);
  s+=rect(xx-body/2,thin?(yy+y(b.open))/2-.7:Math.min(y(b.open),yy),body,thin?1.4:Math.abs(y(b.open)-yy),c,.45)+'</g>';
 }
 if(trend){
  const c=closing>=bars[0].close?up:down;
  s+='<defs><linearGradient id="chartWash" x1="0" x2="0" y1="0" y2="1"><stop stop-color="'+c+'" stop-opacity=".2"/><stop offset="1" stop-color="'+c+'" stop-opacity="0"/></linearGradient></defs>';
  s+='<path fill="url(#chartWash)" d="'+path+'L'+px(x(bars.length-1))+' '+bottom+'L'+px(x(0))+' '+bottom+'Z"/>';
  s+='<path class="trendLine" stroke="'+c+'" stroke-width="1.8" d="'+path+'"/>';
  s+='<circle cx="'+px(x(bars.length-1))+'" cy="'+px(y(closing))+'" r="3" fill="'+c+'"/>';
 }
 if(mark){
  s+=line(x0,y(trigger),x1,y(trigger),amber,"5 5");
  if(Math.abs(y(trigger)-y(closing))>=21)s+=scale(trigger,tag(trigger,"#49341e",amber));
 }
 if(!trend&&hi-lo>closing*.001&&x1>190&&bars.length>3){
  for(const [v,k,dy] of [[hi,"high",-6],[lo,"low",12]]){
   const ix=bars.findIndex(b=>b[k]===v);
   const xx=x(ix),yy=y(v)+dy,dir=xx>x1/2?-1:1;
   const c="#b1c7d8";
   if(yy>8&&yy<bottom+4)
    s+=line(xx,yy-3,xx+dir*9,yy-3,c)+label(xx+dir*12,yy,fmt(v),c,dir>0?"start":"end");
  }
 }
 const ink=current?up:"#a5b4c8";
 s+=line(x0,y(closing),x1,y(closing),current?"#3c9780":"#8294a7","2 4")+scale(closing,tag(closing,ink,"#092027"));
 return {html:s+'<g id="inspection"></g></svg>',dx,mark,above:trigger>hi,
  at:offset=>clamp(Math.floor((offset-x0)/dx),0,bars.length-1),
  cursorY:i=>bars[i]?y(bars[i].close):Infinity,
  inspect:i=>{
   if(i<0||i>=bars.length)return "";
   const xx=x(i),yy=y(bars[i].close);
   return rect(xx-dx/2,top,dx,base-top,"#c1dfef0f")+line(xx,top,xx,base,"#bbcbda","3 4")+
    line(x0,yy,x1,yy,"#acbdcd","3 4")+'<circle cx="'+px(xx)+'" cy="'+px(yy)+'" r="3.5" stroke="#101e2a" stroke-width="1.2" fill="#f4faff"/>'+
    tag(bars[i].close,"#dceafa","#172331");
  }
 };
}
