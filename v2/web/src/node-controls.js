import {rpcNodes,nodePreference,makePublicRpc} from "./read-node.js";

export function mountNodes(scope,select,status,onChange,canChange=()=>true){
 let client=makePublicRpc(nodePreference(scope)),serial=0;
 select.replaceChildren(...rpcNodes.map(n=>new Option(n.label,n.id)));
 select.title="仅切换本网页的读取节点，不更改钱包。公开链上查询由所选节点处理。";
 select.value=client.id;
 const show=(msg,bad=false)=>{
  status.textContent=msg;
  status.classList.toggle("warn",bad);
 };
 const measure=async ()=>{
  const target=client,attempt=++serial;
  show("测量中…");
  try{
   const result=await target.probe(true);
   if(attempt===serial)show(result.latency+" ms");
  }catch(e){
   if(attempt===serial){
    const detail={"节点区块时间异常或落后":"区块落后","节点不是 QKI 主网":"链不匹配","节点响应超时":"连接超时"};
    show(detail[e.message]??"读取失败",true);
   }
  }
 };
 select.onchange=()=>{
  const id=select.value;
  if(!canChange()){select.value=client.id;return}
  nodePreference(scope,id);client=makePublicRpc(id);
  onChange(client);
 };
 return {get client(){return client},measure};
}
