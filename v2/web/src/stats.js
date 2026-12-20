import wqki from "../icons/wqki.png";
import cct from "../icons/cct.png";
import luc from "../icons/luc.jpg";
import {TOKENS,EXPLORER,short,percent,ZERO,pricePair,readablePrice} from "./domain.js";
import {labels,fmtTime,pairName,totals,selectOrders,quantity,netPrice,executionPrice,issue,toCSV} from "./stats-data.js";
import {SnapshotReader} from "./stats-chain.js";
import {mountNodes} from "./node-controls.js";
import {books} from "build:stats";

const $=id=>document.getElementById(id);
const text=(id,value)=>{$(id).textContent=value};
const esc=v=>String(v).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
const link=(type,id,title)=>'<a target="_blank" rel="noopener" href="'+EXPLORER+'/'+type+'/'+encodeURIComponent(id)+'">'+esc(title??short(id))+' ↗</a>';
const icons=new Map([[TOKENS.WQKI.address,wqki],[TOKENS.CCT.address,cct],[TOKENS.LUC.address,luc]]);
function coin(t){
 if(icons.has(t.address))return '<img class="coin" alt="" src="'+icons.get(t.address)+'">';
 if(t.address===TOKENS.USDT.address)return '<i class="coin usdt" aria-hidden="true">₮</i>';
 return '<i class="coin">'+esc(t.symbol[0])+'</i>';
}
const format=(n,t)=>quantity(n,t)+" "+t.symbol;
const compact=s=>s.length>14?Number(s).toLocaleString("en-US",{maximumSignificantDigits:8}):s;
const num=(n,t)=>esc(compact(quantity(n,t)));
const badge=o=>'<span class="badge '+o.status+'">'+labels[o.status]+'</span>';
const line=(name,value)=>'<div class="line"><span>'+esc(name)+'</span><b>'+esc(value)+'</b></div>';
const requested=new URLSearchParams(location.search).get("book");
// Public stats omit the retired CCT book. Personal order management and
// historical reward claims still resolve their original contract.
const publicBooks=books.filter(b=>b.id!=="cct");
const book=publicBooks.find(b=>b.id===requested)??publicBooks[0],{manifest,abi}=book;
if(requested==="cct"){
 const url=new URL(location.href);url.searchParams.delete("book");
 try{history.replaceState(history.state,"",url)}catch{}
}
$("bookTabs").replaceChildren(...publicBooks.map(b=>{
 const a=document.createElement("a");
 a.href="?book="+encodeURIComponent(b.id);a.textContent=b.label;
 if(b===book)a.setAttribute("aria-current","page");
 return a;
}));
text("bookSubtitle","QKI 主网 · "+book.label+" · 全部钱包");
const node=mountNodes("history",$("historyNode"),$("historyLatency"),source=>{
 reader=new SnapshotReader(manifest,abi,source.batch);
 refresh();
},()=>!busy);
let reader=new SnapshotReader(manifest,abi,node.client.batch);
let snapshot=null,summary=null,scope="open",page=0,rows=[],busy=false;
const size=20;
const statuses=["waiting","partial","filled","cancelled","expired"];
$("contract").href=EXPLORER+"/address/"+manifest.contractAddress+"?tab=contract";
text("since","起始区块 "+manifest.deploymentBlock);
text("contract",book.label+"合约 ↗");
function renderTop(){
 const {counts:c,makers,fills,tokens,pairs}=summary;
 $("metrics").innerHTML=[["待成交",c.open,"open"],["累计挂单",c.all,"all"],["全部成交",c.filled,"filled"],["成交次数",fills],["下单钱包",makers]].map(([title,n,key])=>
  key?'<button data-filter="'+key+'"><span>'+title+'</span><b>'+n+'</b></button>':'<div><span>'+title+'</span><b>'+n+'</b></div>').join("");
 $("bands").innerHTML=statuses.filter(k=>c[k]).map(k=>'<i class="'+k+'" style="flex:'+c[k]+'"></i>').join("");
 $("legend").innerHTML=statuses.map(k=>'<button class="'+k+'" data-filter="'+k+'"><i></i>'+labels[k]+' <b>'+c[k]+'</b></button>').join("");
 const assets=tokens.filter(x=>x.open);
 $("inventory").innerHTML=assets.map(a=>'<div class="asset">'+coin(a.t)+'<div><span>'+esc(a.t.symbol)+'<small>'+a.open+' 笔</small></span><b title="'+esc(quantity(a.pending,a.t))+'">'+num(a.pending,a.t)+'</b></div></div>').join("")||'<span class="muted">暂无有效挂单</span>';
 $("assets").innerHTML=tokens.map(x=>'<div class="currency"><strong>'+link("address",x.t.address,x.t.symbol)+'</strong>'+
  line("累计卖出",quantity(x.sold,x.t))+line("累计实收",quantity(x.received,x.t))+line("待成交余量",quantity(x.pending,x.t))+
  line("服务费",quantity(x.fee,x.t))+line("平台份额",quantity(x.platform,x.t))+line("邀请奖励",quantity(x.reward,x.t))+'</div>').join("");
 const prev=$("pair").value;
 $("pair").replaceChildren(new Option("全部交易对",""),...pairs.map(p=>new Option(p.name,p.key)));
 if(pairs.some(p=>p.key===prev))$("pair").value=prev;
}
function selectScope(key){
 scope=["waiting","partial","open"].includes(key)?"open":"all";
 const options=scope==="open"?["waiting","partial"]:statuses;
 $("state").replaceChildren(new Option("全部状态",""),...options.map(k=>new Option(labels[k],k)));
 $("state").value=options.includes(key)?key:"";
 page=0;
}
function renderList(){
 if(!snapshot)return;
 $("tabs").innerHTML=["open","all"].map(k=>'<button data-scope="'+k+'" aria-pressed="'+(scope===k)+'">'+labels[k]+' <b>'+summary.counts[k]+'</b></button>').join("");
 rows=selectOrders(snapshot.orders,{key:$("state").value||scope,pair:$("pair").value,search:$("query").value,risk:$("risk").checked,sort:$("sort").value});
 const pages=Math.ceil(rows.length/size);
 page=Math.max(0,Math.min(page,pages-1));
 const start=page*size;
 text("results","共 "+rows.length+" 笔");
 $("download").disabled=!rows.length;
 $("paging").hidden=pages<=1;$("prev").disabled=!page;$("next").disabled=page+1>=pages;
 text("page",(page+1)+" / "+pages);
 const heads=["交易对 / 挂单时间","下单钱包","净限价","卖出总量","待成交余量","成交进度","状态",""];
 $("list").innerHTML=rows.length?'<div class="order head">'+heads.map(t=>'<span>'+t+'</span>').join("")+'</div>'+
 rows.slice(start,start+size).map((o,i)=>{
  const {side,unit,quote}=pricePair(o.from,o.to);
  const price=netPrice(o),progress=percent(o.sold,o.amountIn),flag=o.active&&issue(o.funding)!=="充足";
  return '<article class="order"><button class="identity" data-index="'+(start+i)+'"><span class="coins">'+coin(o.from)+coin(o.to)+'</span><span><b>'+esc(pairName(o))+'</b><small>'+fmtTime(o.placed.time).slice(5)+'</small></span></button>'+
   '<button class="owner" data-owner="'+esc(o.maker)+'" title="筛选该钱包">'+short(o.maker)+'</button>'+
   '<span data-label="'+side+'" title="'+esc(price+" "+unit)+'">'+esc(readablePrice(price,true))+' <small class="rateUnit">'+esc(quote.symbol)+'</small></span>'+
   '<span data-label="卖出总量">'+num(o.amountIn,o.from)+'</span>'+
   '<strong data-label="待成交余量">'+(o.active?num(o.pending,o.from):"—")+'</strong>'+
   '<div class="progress"><span>'+progress+'%</span><div><i style="width:'+progress+'%"></i></div></div>'+
   '<div class="state">'+badge(o)+(flag?'<small class="flag">同币'+issue(o.funding)+'</small>':"")+'</div>'+
   '<button class="inspect" data-index="'+(start+i)+'">详情</button></article>';
 }).join(""):'<div class="empty">没有符合筛选条件的订单</div>';
}
function details(o){
 const anchor=snapshot;
 const {side,unit}=pricePair(o.from,o.to);
 const rate=v=>readablePrice(v)+" "+unit;
 const execution=(name,part,out)=>{
  const price=executionPrice(o,part,out);
  return price?line(name,rate(price)):"";
 };
 const a=n=>format(n,o.from),b=n=>format(n,o.to),fee=n=>format(n,o.feeAsset),g=o.funding;
 let html='<div class="detailTitle">'+coin(o.from)+'<strong>'+esc(pairName(o))+'</strong>'+badge(o)+'</div>'+
  '<div class="hash">下单钱包 '+link("address",o.maker,o.maker)+'</div>'+
  line("委托数量",a(o.amountIn))+line("已卖出",a(o.sold))+line(o.active?"待成交余量":o.cancel?"撤销余量":"未售出",a(o.remaining))+
  line(side,rate(netPrice(o)))+line("整单最低到账",b(o.minOut))+line("实际到账",b(o.received))+execution("成交均价")+line("最小单笔",a(o.minFill))+
  line("挂单时间",fmtTime(o.placed.time))+line("到期时间",fmtTime(o.deadline));
 if(g)html+='<section class="checks"><strong>本合约余额与授权 · '+issue(g)+'</strong>'+
  line("该钱包 "+g.count+" 笔待成交",a(g.needed))+line("钱包余额",g.balance==null?"未核实":a(g.balance))+
  line("当前授权",g.allowance==null?"未核实":a(g.allowance))+
  '<div id="sim">正在只读试算…</div><small>区块 '+anchor.head+' · 仅读取本次快照，不发送交易</small></section>';
 html+='<h3>累计费用</h3>'+line("结算币种",o.feeAsset.symbol)+line("服务费",fee(o.fee))+line("平台份额",fee(o.platform))+line("邀请奖励",fee(o.reward))+
  (o.quoteFee?'<p class="bookNote">这是成交时累计记账的金额，不是当前可领取余额。</p>':"")+
  (o.referrer===ZERO?"":'<div class="hash">邀请人 '+link("address",o.referrer,o.referrer)+'</div>')+
  '<h3>链上记录</h3><div class="hash">订单 ID <span>'+esc(o.id)+'</span></div><div class="hash">卖出币 '+link("address",o.tokenIn)+' · 买入币 '+link("address",o.tokenOut)+'</div>'+
  '<p>'+link("tx",o.placed.hash,"挂单交易")+'</p>'+
  o.fills.map((f,i)=>'<div class="fill">'+link("tx",f.hash,"成交 "+(i+1)+" · "+fmtTime(f.time))+line("卖出",a(f.part))+line("实收",b(f.netOut))+execution("成交价",f.part,f.netOut)+line("服务费",fee(f.fee))+'</div>').join("")+
  (o.cancel?'<p>'+link("tx",o.cancel.hash,"撤单 · "+fmtTime(o.cancel.time))+'</p>':"");
 $("body").innerHTML=html;$("detail").showModal();$("detail").scrollTop=0;
 if(g){
  const sim=$("sim");
  reader.diagnose(o,anchor).then(checks=>{sim.innerHTML=checks.map((v,i)=>line(i?"最小拆单":"剩余整笔",v)).join("")})
   .catch(()=>{sim.textContent="合约试算暂不可用，请刷新后重试"});
 }
}
function reset(key="open"){
 $("query").value="";$("pair").value="";$("risk").checked=false;$("sort").value="recent";selectScope(key);renderList();
}
$("dashboard").onclick=e=>{
 const b=e.target.closest("button");if(!b)return;
 const {filter,scope:key,index,owner}=b.dataset;
 if(filter){reset(filter);$("book").scrollIntoView({block:"start"})}
 else if(key){selectScope(key);renderList()}
 else if(index!=null)details(rows[Number(index)]);
 else if(owner){$("query").value=owner;page=0;renderList()}
};
$("close").onclick=()=>$("detail").close();
$("reset").onclick=()=>reset();
$("prev").onclick=()=>{page--;renderList()};
$("next").onclick=()=>{page++;renderList()};
$("showAssets").onclick=()=>{
 const hide=$("assets").hidden=!$("assets").hidden;
 $("showAssets").setAttribute("aria-expanded",String(!hide));text("showAssets","分币统计与费用 "+(hide?"＋":"−"));
};
for(const id of ["state","query","pair","sort","risk"])$(id).oninput=()=>{page=0;renderList()};
$("download").onclick=()=>{
 const a=document.createElement("a"),url=URL.createObjectURL(new Blob([toCSV(rows,snapshot.head)],{type:"text/csv;charset=utf-8"}));
 a.href=url;a.download="qkswap-v2-"+book.id+"-"+snapshot.head+"-"+scope+".csv";a.click();setTimeout(()=>URL.revokeObjectURL(url),2500);
};
async function refresh(){
 if(busy||$("detail").open)return;
 busy=true;$("refresh").disabled=$("historyNode").disabled=true;$("led").className="busy";
 node.measure();
 try{
  const data=await reader.sync(note=>{if(!snapshot)text("loading",note)});
  if(data!==snapshot){
   snapshot=data;summary=totals(data.orders);renderTop();renderList();
  }
  $("dashboard").hidden=false;$("warning").hidden=true;$("loading").hidden=true;
  const stale=Date.now()/1000-snapshot.now>180;
  $("led").className=stale?"warn":"";
  text("status",(stale?"等待新区块":"最新区块")+" · "+fmtTime(snapshot.now).slice(5)+" 北京时间");
  text("height","#"+snapshot.head);
 }catch{
  $("led").className="warn";$("warning").hidden=false;$("loading").hidden=true;
  text("status","同步失败");
  text("warning",snapshot?"无法核实最新区块，已保留上次成功快照。请稍后刷新。":"无法核实链上数据，请检查网络后点击刷新。");
 }finally{busy=false;$("refresh").disabled=$("historyNode").disabled=false}
}
selectScope("open");$("refresh").onclick=refresh;
setInterval(()=>{if($("auto").checked&&!document.hidden)refresh()},30000);
document.addEventListener("visibilitychange",()=>{if(!document.hidden&&$("auto").checked)refresh()});
refresh();
