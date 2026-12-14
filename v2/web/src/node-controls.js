import {rpcNodes,nodePreference,makePublicRpc} from "./read-node.js";

export function mountNodes(scope,select,status,onChange,canChange=()=>true){
 let client=makePublicRpc(nodePreference(scope)),serial=0;
 select.replaceChildren(...rpcNodes.map(n=>new Option(n.label,n.id)));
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
   if(attempt===serial)show(e.message==="节点区块时间异常或落后"?"区块落后":"读取失败",true);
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
