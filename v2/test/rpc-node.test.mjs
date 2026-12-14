import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {makePublicRpc,rpcNodes,nodePreference} from "../web/src/read-node.js";
import {mountNodes} from "../web/src/node-controls.js";
const chain="0x133f0d5";
const hash="0x"+"12".repeat(32);
const header=(secondsAgo=0)=>({number:"0x246a",hash,timestamp:"0x"+Math.floor(Date.now()/1000-secondsAgo).toString(16)});
const ok=(q,result)=>({jsonrpc:"2.0",id:q.id,result});
function harness({wrongChain=false,stale=false,drop=false}={}){
 const calls=[];
 const fetcher=async(url,req)=>{
  const data=JSON.parse(req.body),list=Array.isArray(data)?data:[data];
  calls.push({url,req,list});
  const replies=list.map(q=>ok(q,q.method==="eth_chainId"?wrongChain?"0x1":chain:q.method==="eth_getBlockByNumber"?header(stale?600:0):q.method==="eth_getLogs"?[]:"0xab"));
  return {ok:true,json:async()=>Array.isArray(data)?(drop?replies.slice(1):replies.reverse()):replies[0]};
 };
 return {calls,fetcher};
}
test("each view's reads use the selected RPC for head, price calls and historical logs",async()=>{
 const {calls,fetcher}=harness();
 const market=makePublicRpc("rpc3",fetcher),history=makePublicRpc("rpc2",fetcher);
 const [p]=await Promise.all([market.probe(true),market.read("eth_call",[{to:"0x10",data:"0x"},"latest"])]);
 const rows=await history.batch([["eth_getLogs",{}],["eth_getBlockByNumber","latest",false]]);
 assert(p.latency>=1);
 assert.equal(p.block.number,"0x246a");assert.deepEqual(rows[0].result,[]);assert.equal(rows[1].result.hash,hash);
 assert.deepEqual(calls.map(c=>[c.url,c.list.map(q=>q.method)]),[
  [rpcNodes[1].url,["eth_chainId","eth_getBlockByNumber"]],
  [rpcNodes[1].url,["eth_call"]],
  [rpcNodes[0].url,["eth_chainId","eth_getBlockByNumber"]],
  [rpcNodes[0].url,["eth_getLogs","eth_getBlockByNumber"]]
 ]);
 assert(calls.every(c=>c.req.credentials==="omit"&&c.req.redirect==="error"&&c.req.cache==="no-store"));
});
test("invalid chains, stale heads or missing batch results are rejected before use",async()=>{
 for(const condition of [{wrongChain:true},{stale:true},{drop:true}]){
  const {calls,fetcher}=harness(condition);
  await assert.rejects(makePublicRpc("rpc2",fetcher).read("eth_call",[]));
  assert.equal(calls.length,1);
 }
});
test("read clients refuse signing and never silently fail over",async()=>{
 let count=0;
 const c=makePublicRpc("rpc3",async(url)=>{assert.equal(url,rpcNodes[1].url);count++;throw Error("offline")});
 await assert.rejects(c.read("eth_sendTransaction",[]),/只读/);
 await assert.rejects(c.batch([["eth_sign","0x","0x"]]),/只读/);
 assert.equal(count,0);
 await assert.rejects(c.probe(),/offline/);
 assert.equal(count,1);
 assert.throws(()=>makePublicRpc("https://other.invalid"));
});
test("history preference is independent of market, persists, and refreshes the actual client", ()=>{
 const map=new Map(),oldStorage=globalThis.localStorage,oldOption=globalThis.Option;
 try{
  globalThis.localStorage={getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v)};
  globalThis.Option=class {constructor(text,value){Object.assign(this,{text,value})}};
  const select={replaceChildren(...options){this.options=options}},status={classList:{toggle(){}}};
  const chosen=[];
  const control=mountNodes("history",select,status,client=>chosen.push(client));
  assert.equal(select.options.length,11);
  assert.equal(new Set(rpcNodes.map(n=>n.url)).size,11);
  assert(rpcNodes.every(n=>URL.canParse(n.url)&&new URL(n.url).protocol==="https:"));
  const target=rpcNodes.find(n=>n.id!==control.client.id).id;
  select.value=target;select.onchange();
  assert.equal(chosen[0].id,target);
  assert.equal(control.client.id,target);
  assert.equal(nodePreference("history"),target);
  assert.notEqual(nodePreference("market"),target);
 }finally{globalThis.localStorage=oldStorage;globalThis.Option=oldOption}
});
test("public HTML includes independent controls; the stats page keeps wallet code out",()=>{
 const html=file=>readFileSync(new URL(file,import.meta.url),"utf8");
 const release=html("../web/release/index.html"),stats=html("../web/release/stats/index.html");
 for(const id of ["marketNode","historyNode","marketLatency","historyLatency"])assert(release.includes('id="'+id+'"'));
 assert(stats.includes('id="historyNode"')&&stats.includes('id="historyLatency"'));
 assert.doesNotMatch(stats,/eth_sendTransaction|eth_requestAccounts|window\.ethereum/);
 const demo=html("../web/docs/index.html");
 assert(demo.includes('id="marketNodeBar" hidden')&&demo.includes('id="historyNodeBar" hidden'));
});
test("stats only allows the 11 selected HTTPS node origins, and demo stays offline",()=>{
 const page=file=>readFileSync(new URL(file,import.meta.url),"utf8");
 const live=page("../web/release/stats/index.html");
 const origins=live.match(/connect-src ([^;]+);/)[1].split(" ");
 assert.deepEqual(origins,rpcNodes.map(n=>new URL(n.url).origin));
 assert.match(page("../web/docs/index.html"),/connect-src 'none';/);
 for(const html of [live,page("../web/release/index.html")]){
  assert(html.includes("rpcSheet")&&html.includes("rpcGroups")&&html.includes("rpcChoice"));
 }
});
