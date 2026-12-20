import assert from 'node:assert/strict';
import test from 'node:test';
import {makePublicRpc} from '../web/src/read-node.js';
const hex=n=>"0x"+n.toString(16);
function make(opts){
 const seen=[],now=Math.floor(Date.now()/1000);
 const client=makePublicRpc("qkirpc1",async (url,{body})=>{
  assert.equal(url,"https://rpc1.qkirpc.org");
  const list=JSON.parse(body);
  const replies=list.map(({id,method,params})=>{
   seen.push(method);
   const tip={number:hex(opts.head||12345),hash:"0x"+"a".repeat(64),timestamp:hex(now-(opts.age??600))};
   if(opts.mismatch&&params[0]===tip.number)tip.hash="0x"+"b".repeat(64);
   const result={eth_chainId:hex(20181205),eth_getBlockByNumber:tip,eth_syncing:opts.sync??false,eth_blockNumber:hex(opts.head||12345)}[method];
   return {id,jsonrpc:"2.0",result};
  });
  return {ok:true,json:async()=>replies.reverse()};
 });
 return {client,seen};
}
test("An idle QKI head is identified separately from syncing without switching endpoints",async()=>{
 const setup={age:520},x=make(setup);
 assert.equal((await x.client.probe()).waiting,true);
 assert(x.seen.includes("eth_syncing"));
 setup.age=5;setup.head=12346;
 assert.equal((await x.client.probe(true)).waiting,false);
 setup.head=12344;
 await assert.rejects(x.client.probe(true),/高度回退/);
});
test("Sync, timestamp errors and inconsistent reads still block use",async()=>{
 await assert.rejects(make({sync:{currentBlock:"0x01"}}).client.probe(),/同步中/);
 await assert.rejects(make({age:-300}).client.probe(),/时间异常/);
 await assert.rejects(make({mismatch:true}).client.probe(),/区块有变化/);
});
