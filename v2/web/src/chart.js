const fmt=n=>n<0.00001?n.toPrecision(4):n<.1?n.toFixed(5):n<1?n.toFixed(5):n<10?n.toFixed(4):n<1000?n.toFixed(3):n.toPrecision(5);
const pad=n=>String(n).padStart(2,"0");
const at=(ms,span)=>{
 const d=new Date(ms);
 return span>=168?pad(d.getMonth()+1)+"/"+pad(d.getDate()):pad(d.getHours())+":"+pad(d.getMinutes());
};
export function mockSeries(spot,span) {
 const series=[],knots=[0,-.13,.03,-.06,.18,.22,.1,.36,.42,.2,.18,.31,.14,.08,.29,.49,.43,.7,.46,.58,.5,.67,.64,.83,.94,.72,.79,.66,.75,.71,.88,.76,.94,.89,1];
 let seed=span*15331+7;
 const random=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296};
 const amp=span===1?.013:span===24?.038:.094;
 const now=Date.now();
 let noise=0;
 for(let i=0;i<=340;i++){
  const j=Math.min(33,Math.floor(i/10)),f=i/10-j;
  noise=noise*.72+(random()-.5)*.118;
  const offset=knots[j]*(1-f)+knots[j+1]*f+noise+(span===24?0:.15*Math.sin(i/12));
  series.push({t:now-(340-i)/340*span*3600000,v:i===340?spot:spot*(1-amp+amp*offset)});
 }
 return series;
}
export function draw(el,points,limit,span,demo) {
 if(!points.length){el.innerHTML='<div class="empty">暂时无法读取交易池</div>';return}
 const w=el.clientWidth,h=el.clientHeight;
 if(!w || !h)return;
 const compact=w<480,axis=compact?62:76,x0=2,x1=w-axis,top=14,bottom=h-27;
 const values=points.map(p=>p.v),last=values.at(-1);
 const showLimit=limit>0&&limit<last*1.18&&limit>last*.82;
 let low=Math.min(...values),high=Math.max(...values);
 if(showLimit){low=Math.min(low,limit);high=Math.max(high,limit)}
 const pad=Math.max((high-low)*.08,last*.001);
 low-=pad;high+=pad;
 const x=i=>x0+(x1-x0)*i/Math.max(1,values.length-1);
 const y=v=>top+(bottom-top)*(high-v)/(high-low);
 const label=(xx,yy,s,color="#8c9bad",align="start",weight=400)=>'<text x="'+xx+'" y="'+yy+'" fill="'+color+'" text-anchor="'+align+'" font-weight="'+weight+'">'+s+'</text>';
 const line=(x,y,b,c,col,dash="")=>'<path d="M'+x+' '+y+'L'+b+' '+c+'" stroke="'+col+'" stroke-width="1" stroke-dasharray="'+dash+'"/>';
 const tag=(v,c,fg)=>'<rect x="'+(x1+5)+'" y="'+(y(v)-10)+'" width="'+(axis-6)+'" height="20" rx="4" fill="'+c+'"/>'+label(x1+(axis+4)/2,y(v)+4,fmt(v),fg,"middle",600);
 let s='<svg viewBox="0 0 '+w+' '+h+'"><defs><linearGradient x1="0" x2="0" y1="0" y2="1" id="wash"><stop stop-color="#32e9b0" stop-opacity=".23"/><stop offset="1" stop-color="#32e9b0" stop-opacity=".005"/></linearGradient></defs>';
 const ticks=compact?3:4,cols=compact?3:5;
 for(let i=0;i<=ticks;i++){
  const v=low+(high-low)*i/ticks;
  s+=line(x0,y(v),x1,y(v),"#24303c","3 5");
  if(Math.abs(y(v)-y(last))>17 && (!showLimit || Math.abs(y(v)-y(limit))>17))s+=label(w-4,y(v)+4,fmt(v),"#8192a4","end");
 }
 for(let i=0;i<=cols;i++){
  const n=Math.round((points.length-1)*i/cols);
  if(points.length<cols+1&&i!==cols)continue;
  s+=line(x(n),top,x(n),bottom,"#1a2530","3 5");
  s+=label(x(n),h-4,at(points[n].t,span),"#8495a8",n===0?"start":i===cols?"end":"middle");
 }
 const path=values.map((v,i)=>(i?"L":"M")+x(i).toFixed(2)+" "+y(v).toFixed(2)).join("");
 if(values.length>1){
  s+='<path d="'+path+'L'+x1+' '+bottom+'L'+x0+' '+bottom+'Z" fill="url(#wash)"/>';
  s+='<path d="'+path+'" fill="none" stroke="#41e1b3" stroke-width="'+(compact?1.6:2)+'"/>';
 }
 if(showLimit){s+=line(x0,y(limit),x1,y(limit),"#dfa450","6 5");if(Math.abs(y(limit)-y(last))>21)s+=tag(limit,"#3b3022","#ffc46a")}
 s+=line(x0,y(last),x1,y(last),"#359580","2 5")+tag(last,"#48e3b6","#08291f");
 s+='<circle cx="'+x(values.length-1)+'" cy="'+y(last)+'" r="8" fill="#44dbad30"/><circle cx="'+x(values.length-1)+'" cy="'+y(last)+'" r="3.8" fill="#5affc8"/>';
 if(!demo&&points.length<2)s+=label((x1-x0)/2,bottom-15,"正在采集池价","#9cafbf","middle");
 el.innerHTML=s+'<g id="inspection"></g></svg>';
 const g=el.querySelector("#inspection");
 el.onpointermove=e=>{
  const i=Math.max(0,Math.min(points.length-1,Math.round((e.clientX-el.getBoundingClientRect().left-x0)/(x1-x0)*(points.length-1))));
  const xx=x(i),yy=y(values[i]),left=Math.min(Math.max(xx-70,0),w-145);
  g.innerHTML=line(xx,top,xx,bottom,"#709b9b","4 4")+'<circle cx="'+xx+'" cy="'+yy+'" fill="#c7fff2" r="4"/><rect x="'+left+'" y="0" width="140" height="26" rx="6" fill="#263641"/>'+label(left+70,17,at(points[i].t,span)+" · "+fmt(values[i]),"#ecf7ff","middle",600);
 };
 el.onpointerleave=()=>{g.innerHTML=""};
}
