import {account,format,spot} from "./engine.js";
import {TOKENS} from "../web/src/domain.js";
import wqki from "../web/icons/wqki.png";
import cct from "../web/icons/cct.png";
import luc from "../web/icons/luc.jpg";

export const $=s=>document.getElementById(s);
export const set=(key,s)=>{$(key).textContent=s};
export const escape=s=>String(s).replace(/[&<>'"]/g,k=>({"&":"&amp;","<":"&lt;",">":"&gt;","'":"&#39;",'"':"&quot;"}[k]));
export function fmt(n,d=24,digits=7){
 if(n==null)return "—";
 const exact=format(n,d),v=Number(exact);
 if(v!==0&&(Math.abs(v)<1e-6||Math.abs(v)>=1e9))return v.toExponential(Math.min(4,digits-1));
 return v.toLocaleString("en-US",{maximumSignificantDigits:digits,useGrouping:false});
}
export const pct=(n,b)=>b===0n?"—":(n>0n?"+":"")+fmt(n*1000000n/b,4,5)+"%";
export const line=(label,v)=>'<div class="line"><span>'+escape(label)+'</span><b>'+escape(v)+'</b></div>';
export const pairName=p=>p.base.symbol+" / "+p.quote.symbol;
const tone=n=>n>0n?"buy":n<0n?"sell":"muted";
const iconMap={[TOKENS.WQKI.address]:wqki,[TOKENS.CCT.address]:cct,[TOKENS.LUC.address]:luc};
export function logo(t){
 const src=iconMap[t.address];
 if(t.address===TOKENS.USDT.address)return '<span class="coin usdt"><svg class="logo" viewBox="0 0 32 32"><path d="M4 4h24v5H19v5c14 .6 16 5 0 6v9h-6v-9c-16-1-14-5 0-6V9H4zm9 11c-14 1-13 4 3 4s17-3 3-4v3h-6z" fill-rule="evenodd"/></svg></span>';
 return '<span class="coin">'+(src?'<img alt="" src="'+src+'">':escape(t.symbol[0]))+'</span>';
}
export const clock=t=>t?new Date(t*1000).toLocaleTimeString("zh-CN",{hour12:false,timeZone:"Asia/Shanghai"}):"—";
export function plot(s){
 const node=$("chart"),w=node.clientWidth,h=node.clientHeight;
 if(!w||!h)return;
 const gap=w<400?75:96,l=8,r=w-gap-5,top=14,bot=h-14;
 const all=[...s.bounds,...s.marks],low=all.reduce((a,b)=>a<b?a:b),high=all.reduce((a,b)=>a>b?a:b);
 const pos=n=>bot-(bot-top)*Number(n-low)/Number(high-low);
 const px=spot(s.pool),py=pos(px);
 const mint="#56e9bb",pink="#ff8096",amber="#f8cd72";
 const text=(x,y,v,c,anchor="start",fs=11)=>'<text x="'+x+'" y="'+y+'" font-size="'+fs+'" text-anchor="'+anchor+'" fill="'+c+'">'+escape(v)+'</text>';
 const ln=(x,y,x2,y2,c,opts="")=>'<line x1="'+x+'" x2="'+x2+'" y1="'+y+'" y2="'+y2+'" stroke="'+c+'" '+opts+'/>';
 const rect=(x,y,b,d,color,rx=0)=>'<rect x="'+x+'" y="'+y+'" width="'+b+'" height="'+d+'" rx="'+rx+'" fill="'+color+'"/>';
 let html='<svg viewBox="0 0 '+w+' '+h+'" aria-hidden="true"><defs><linearGradient id="shade" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#74acff" stop-opacity=".32"/><stop offset="1" stop-color="#74acff" stop-opacity="0"/></linearGradient></defs>';
 for(let j=0;j<=6;j++)html+=ln(l+j*(r-l)/6,top,l+j*(r-l)/6,bot,"#243342",'stroke-dasharray="2 5"');
 for(const c of s.cells){
  const a=pos(c.hi),b=pos(c.lo);
  html+=rect(l,a,r-l,Math.max(0,b-a-1),!c.armed?"#7883920c":c.qty?"#ff80960a":"#56e9bb0a");
 }
 const labels=[py];
 for(const c of s.cells){
  const p=c.qty?c.hi:c.lo,y=pos(p),col=!c.armed?"#718699":c.qty?pink:mint;
  html+=ln(l,y,r,y,col,'opacity=".56" stroke-dasharray="4 4"');
  if(labels.every(v=>Math.abs(v-y)>17)){
   html+=text(w-4,y+4,fmt(p,24,w<400?6:8),col,"end",w<400?10:12);
   labels.push(y);
  }
 }
 const start=s.ticks-s.marks.length+1,x=i=>l+Math.min(1,(i+1)/Math.max(14,s.marks.length))*(r-l-6);
 const pts=s.marks.map((p,i)=>[x(i),pos(p)].join(","));
 if(pts.length>1)html+='<path d="M'+pts.join(" L")+' L'+x(pts.length-1)+','+bot+' L'+x(0)+','+bot+' Z" fill="url(#shade)"/><polyline points="'+pts.join(" ")+'" stroke="#8ebcff" stroke-width="2"/>';
 for(const t of s.trades){
  if(t.tick<start)break;
  const cx=x(t.tick-start),cy=pos(t.price),d=t.sell?-1:1;
  html+='<path d="M'+cx+','+(cy+d*4)+'l-4,'+(d*7)+'h8z" fill="'+(t.sell?pink:mint)+'"/>';
 }
 html+=ln(l,py,r+4,py,amber,'stroke-dasharray="3 3"')+rect(r+3,py-10,gap+1,20,amber,4);
 html+=text(r+3+gap/2,py+3.8,fmt(px,24,w<400?6:8),"#312a1b","middle",w<400?10:11.5);
 html+='<circle cx="'+x(pts.length-1)+'" cy="'+py+'" r="5.5" fill="#f8cd723b"/><circle cx="'+x(pts.length-1)+'" cy="'+py+'" r="3" fill="'+amber+'"/>';
 if(pts.length===1&&r-l>140){
  const v=s.replayed?"区间无新样本":"等待下一次采样",cx=(l+r)/2,cy=py>h*.58?py-30:py+30;
  html+=rect(cx-52,cy-11,104,22,"#182738",6)+text(cx,cy+4,v,"#acc0d8","middle");
 }
 node.innerHTML=html+"</svg>";
}
export function display(s,mode){
 const p=s.pool,px=spot(p),initial=spot(s.origin),a=account(s),q=p.quote,b=p.base;
 const money=n=>fmt(n,q.decimals),signed=n=>(n>0n?"+":"")+money(n);
 const metric=(k,v,cl="")=>'<div><small>'+escape(k)+'</small><b class="'+cl+'">'+escape(v)+'</b></div>';
 const buys=s.cells.filter(c=>!c.qty&&c.armed).length,sells=s.cells.filter(c=>c.qty).length;
 if($("logos").dataset.pair!==b.address+q.address){
  $("logos").innerHTML=logo(b)+logo(q);$("logos").dataset.pair=b.address+q.address;
 }
 set("instrument",pairName(p));set("price",fmt(px,24,9));$("price").title=format(px);
 set("unit",q.symbol);set("delta","较起点 "+pct(px-initial,initial));$("delta").className=tone(px-initial);
 set("buys","待买 "+buys);set("sells","待卖 "+sells);
 set("source",(mode==="manual"?(p.pair?"快照推演":"示例行情"):mode==="history"?"历史回测":"链上只读")+(s.ticks>=120&&mode!=="history"?" · 近 120 点":""));
 set("axisStart","区间 "+fmt(s.bounds[0],24,6)+" – "+fmt(s.bounds.at(-1),24,6));
 set("axisEnd",mode==="manual"?"第 "+s.ticks+" 步":(s.lastTime?clock(s.lastTime)+" · ":"")+"#"+s.lastBlock);
 plot(s);set("currency",q.symbol);set("counts",s.n+" 笔成交 · "+a.cycles+" 轮");
 $("account").innerHTML='<div class="metrics">'+metric("账户净值",money(a.total),"large")+metric("总盈亏",signed(a.pnl),"large "+tone(a.pnl))
   +metric("收益率",pct(a.pnl,s.budget),"large "+tone(a.pnl))+metric("已实现盈亏",signed(s.realized),tone(s.realized))
   +metric("浮动盈亏",signed(a.floating),tone(a.floating))+metric("累计 Gas",money(s.gas))+'</div>';
 $("compare").innerHTML='<span>原仓不动盈亏<b>'+signed(a.holdPnl)+'</b></span><span>相对持有<b class="'+tone(a.excess)+'">'+signed(a.excess)+'</b></span>';
 $("position").innerHTML=line("起始本金",money(s.budget)+" "+q.symbol)+line("持仓",fmt(a.held,b.decimals)+" "+b.symbol)+line("持仓市值",money(a.value))
  +line("计价币余额",money(s.cash))+line("每格买入金额",money(s.lot))+line("买单预留（含待启用）",money(s.cash-a.available))
  +line("累计费税估值（已计入成交）",money(s.fees))+line("平台费 / 池费",fmt(s.cost.service,2)+"% / 0.3%")
  +line("买入税 / 卖出税 / 计价币税",[s.cost.buy,s.cost.sell,s.cost.quote].map(n=>fmt(n,2)+"%").join(" / "))
  +line("每笔 Gas",money(s.cost.gas))+(p.pair?line("池子",p.pair):"")
  +'<p>总盈亏 = 已实现盈亏 + 浮动盈亏 − Gas。费税已计入成交价。持仓按池价估值，未扣清仓成本。</p>';
}
export function renderOrders(s,history){
 const b=s.pool.base,q=s.pool.quote;
 const field=(v,sub="",cl="")=>'<span class="'+cl+'">'+escape(v)+(sub?'<small>'+escape(sub)+'</small>':"")+'</span>';
 const row=(body,head=false)=>'<div class="row'+(history?" trade":"")+(head?" head":"")+'">'+body+'</div>';
 const head=labels=>row(labels.map(t=>field(t)).join(""),true);
 let html="";
 if(!history){
  html=head(["格位","当前挂单","支付数量","成交后补单"])+s.cells.slice().reverse().map(c=>{
   const sell=!!c.qty,token=sell?b:q,v=sell?c.qty:s.lot;
   return row(field("#"+(c.i+1),!c.armed?"待启用":sell?"待卖":"待买",!c.armed?"muted":sell?"sell":"buy")
    +field(fmt(sell?c.hi:c.lo),sell?"最低净卖价":"最高净买价")+field(fmt(v,token.decimals),token.symbol)
    +field(fmt(sell?c.lo:c.hi),sell?"再买入":"再卖出",sell?"buy":"sell"));
  }).join("");
  set("booknote","价格按 "+q.symbol+" / "+b.symbol+" 显示。买入后，全额到账数量会挂到同一格的卖价。");
 }else{
  html=head(["成交 / 格位","实际到账","净成交价","已实现盈亏"])+s.trades.map(t=>{
   const token=t.sell?q:b;
   return row(field((t.sell?"卖":"买")+" · "+(t.i+1),t.block?"#"+t.block:clock(t.time),t.sell?"sell":"buy")
    +field(fmt(t.out,token.decimals),token.symbol)+field(fmt(t.net),"限 "+fmt(t.limit,24,5))
    +field(t.sell?fmt(t.pnl,q.decimals):"—",q.symbol,t.sell?tone(t.pnl):"muted"));
  }).join("");
  if(!s.n)html+='<div class="empty muted">还没有成交，净价达到网格线后才会撮合。</div>';
  set("booknote","显示并导出最近 500 笔。卖出盈亏按持仓成本计算，Gas 单独累计。");
 }
 $("orders").innerHTML=html;$("csv").disabled=!s.n;
}
export function csv(s){
 const {base:b,quote:q,pair}=s.pool;
 const rows=[["序号","格位","方向","区块","时间 UTC","池地址","基础币","计价币","池价","净限价","净成交价","支付量","支付币","实收量","实收币","反向挂价","平台费（支付币）","转入税（支付币）","转出税（实收币）","Gas（计价币）","已实现盈亏（计价币）"]];
 for(const t of s.trades.slice().reverse()){
  const a=t.sell?b:q,z=t.sell?q:b;
  rows.push([t.n,t.i+1,t.sell?"卖":"买",t.block??"",t.time?new Date(t.time*1000).toISOString():"",pair||"示例",b.address,q.address,
   format(t.price),format(t.limit),format(t.net),format(t.pay,a.decimals),a.symbol,format(t.out,z.decimals),z.symbol,format(t.again),
   format(t.service,a.decimals),format(t.inputTax,a.decimals),format(t.outputTax,z.decimals),format(t.gas,q.decimals),t.sell?format(t.pnl,q.decimals):""]);
 }
 const safe=v=>'"'+String(v).replace(/^[\s=+@-]/,"'$&").replaceAll('"','""')+'"';
 return "\uFEFF"+rows.map(row=>row.map(safe).join(",")).join("\r\n");
}
