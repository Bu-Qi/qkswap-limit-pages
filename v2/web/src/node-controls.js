import {rpcNodes,nodePreference,makePublicRpc,defaultRpcNode} from "./read-node.js";

const groups=["qkiscan.io","qkirpc.org","IP 直连"];
const host=n=>new URL(n.url).hostname;
const group=n=>groups.findIndex((g,i)=>i===2||host(n).endsWith("."+g));
const byId=id=>rpcNodes.find(n=>n.id===id);
const glyph={
 network:'<path d="M6 15l4-8m4 0 4 8M9 18h6"/><circle cx="12" cy="5" r="3"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="18" r="3"/>',
 down:'<path d="m6 9 6 6 6-6"/>',
 arrow:'<path d="m9 6 6 6-6 6"/>',
 check:'<path d="m5 12 4 4L19 6"/>',
 close:'<path d="M6 6l12 12m0-12L6 18"/>',
 refresh:'<path d="M20 11a8 8 0 1 0-2 6M20 5v6h-6"/>',
 server:'<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h1m-1 9h1"/>',
 shield:'<path d="M12 2 4 5v6c0 5 4 9 8 11 4-2 8-6 8-11V5L12 2Z"/><path d="m9 11 2 2 4-4"/>'
};
const icon=k=>'<svg aria-hidden="true" viewBox="0 0 24 24">'+glyph[k]+'</svg>';

// Retain a native select for non-dialog browsers. Only a chosen endpoint is queried.
// Tab navigation and displaying the catalogue make no requests to other providers.
function enhance(scope,select,status,current,change,retry){
 if(typeof HTMLDialogElement==="undefined"||typeof HTMLDialogElement.prototype.showModal!=="function"||!select.closest)return;
 const bar=select.closest(".readNode");
 if(!bar)return;
 const title=scope==="market"?"行情节点":"订单节点";
 const page=scope==="market"?"行情和 K 线":"挂单和成交记录";
 const button=document.createElement("button"),sheet=document.createElement("dialog");
 const name=select.id+"Picker";
 sheet.id=name;sheet.className="rpcSheet";sheet.setAttribute("aria-labelledby",name+"Title");
 button.className="rpcControl";button.type="button";button.setAttribute("aria-haspopup","dialog");button.setAttribute("aria-controls",name);
 button.setAttribute("aria-expanded","false");
 button.innerHTML='<span class="rpcScope">'+icon("network")+title+'</span><b></b><span class="rpcPing"><i></i></span>'+icon("down");
 const ping=button.querySelector(".rpcPing");
 ping.append(status);
 bar.querySelector("label").hidden=true;select.hidden=true;
 bar.append(button);
 sheet.innerHTML='<div class="rpcGrip"></div><div class="rpcHeader"><span class="rpcMark">'+icon("network")+'</span>'+
  '<div><h2 id="'+name+'Title">选择'+title+'</h2><p>QKI 主网 · '+page+'</p></div>'+
  '<button class="rpcClose" type="button" aria-label="关闭节点选择" autofocus>'+icon("close")+'</button></div>'+
  '<div class="rpcNow"><div><span>当前连接</span><strong></strong></div><button type="button" class="rpcRetry" aria-label="重新测速">'+icon("refresh")+'<span></span></button></div>'+
  '<div class="rpcGroups" role="group" aria-label="节点来源"></div>'+
  '<div class="rpcList" role="group" aria-label="可选节点"></div>'+
  '<div class="rpcHint" role="status"></div>'+
  '<div class="rpcFoot">'+icon("shield")+'<span>仅切换页面读取节点，钱包网络和交易签名保持不变。</span></div>';
 document.body.append(sheet);
 const $=s=>sheet.querySelector(s);
 const tabs=$(".rpcGroups"),list=$(".rpcList"),hint=$(".rpcHint");
 let section=0;
 function render(i){
  section=i;
  [...tabs.children].forEach((t,j)=>t.setAttribute("aria-pressed",String(j===section)));
  const active=current();
  const nodes=rpcNodes.filter(n=>group(n)===section);
  list.replaceChildren(...nodes.map(n=>{
   const chosen=n.id===active.id;
   const b=document.createElement("button");
   b.type="button";b.className="rpcChoice";
   b.setAttribute("aria-pressed",String(chosen));
   b.innerHTML='<span class="rpcHostIcon">'+icon("server")+'</span><strong></strong>'+
    (n.id===defaultRpcNode?'<small>默认</small>':'')+
    '<span class="rpcPick">'+icon(chosen?"check":"arrow")+'</span>';
   b.querySelector("strong").textContent=host(n);
   b.onclick=()=>{
    if(!chosen&&!change(n.id)){hint.textContent="正在更新数据，请稍后再切换。";return}
    sheet.close();
   };
   return b;
  }));
  list.scrollTop=0;
  hint.textContent=section===2?"直连 IP 需要有效的 HTTPS 证书。若连接失败，请切回域名节点。":"";
 }
 for(const [i,label] of groups.entries()){
  const tab=document.createElement("button");
  tab.type="button";tab.textContent=label;tab.onclick=()=>render(i);
  tabs.append(tab);
 }
 button.onclick=()=>{
  render(group(current()));button.setAttribute("aria-expanded","true");sheet.showModal();
 };
 $(".rpcClose").onclick=()=>sheet.close();
 sheet.addEventListener("click",e=>{
  if(e.target!==sheet)return;
  const r=sheet.getBoundingClientRect();
  if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)sheet.close();
 });
 sheet.addEventListener("close",()=>{
  button.setAttribute("aria-expanded","false");button.focus({preventScroll:true});
 });
 $(".rpcRetry").onclick=()=>retry(true);
 return (text,state,measuring)=>{
  const value=host(current());
  button.querySelector("b").textContent=value;
  button.setAttribute("aria-label","选择"+title+"，"+value+"，"+text);
  button.dataset.state=sheet.dataset.state=state;
  $(".rpcNow strong").textContent=value;
  $(".rpcNow div span").textContent=state==="error"?"当前节点 · 连接异常":"当前节点";
  $(".rpcRetry span").textContent=text;
  $(".rpcRetry").disabled=measuring;
 };
}

export function mountNodes(scope,select,status,onChange,canChange=()=>true){
 let client=makePublicRpc(nodePreference(scope)),serial=0,settled=false,paint;
 select.replaceChildren(...rpcNodes.map(n=>new Option(n.label,n.id)));
 select.title="仅切换本网页的读取节点，不更改钱包。公开链上查询由所选节点处理。";
 select.value=client.id;
 const show=(msg,state="checking",pending=false)=>{
  status.textContent=msg;
  status.classList.toggle("warn",state==="error");
  paint?.(msg,state,pending);
 };
 const measure=async(manual=false)=>{
  const target=client,attempt=++serial;
  if(manual||!settled)show("测速中","checking",true);
  try{
   const {latency,waiting,block}=await target.probe(true);
   if(attempt===serial){
    status.title="区块 #"+Number(BigInt(block.number))+" · "+new Date(Number(BigInt(block.timestamp))*1000).toLocaleString("zh-CN",{timeZone:"Asia/Shanghai"})+" 北京时间 · "+latency+" ms";
    show(waiting?"等待新区块":latency+" ms",waiting||latency>900?"slow":"ok");
   }
  }catch(e){
   if(attempt===serial){
    status.title="";
    const detail={"节点高度回退":"高度回退","节点同步中":"正在同步","区块时间异常":"时间异常","节点不是 QKI 主网":"链不匹配","节点响应超时":"连接超时"};
    show(detail[e.message]??"读取失败","error");
   }
  }finally{if(attempt===serial)settled=true}
 };
 function change(id){
  if(!canChange()||select.disabled){select.value=client.id;return false}
  if(client.id===id)return true;
  const next=makePublicRpc(id);
  nodePreference(scope,id);client=next;select.value=id;
  ++serial;settled=false;show("测速中","checking",true);
  onChange(client);
  return true;
 }
 select.onchange=()=>change(select.value);
 paint=enhance(scope,select,status,()=>byId(client.id),change,measure);
 show("测速中","checking",true);
 return {get client(){return client},measure};
}
