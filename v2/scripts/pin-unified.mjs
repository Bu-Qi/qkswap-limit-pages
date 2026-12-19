import {readFileSync} from "node:fs";
import {getAddress,ContractFactory,keccak256,zeroPadValue,getBytes,hexlify} from "ethers";
import {compile,compiledContract} from "../compile.mjs";
import {FACTORY,TREASURY,TOKENS,CHAIN_ID} from "../web/src/domain.js";
import assert from "node:assert/strict";

const load=path=>readFileSync(new URL("../"+path,import.meta.url),"utf8");
export const executor=getAddress("0xd0A37FC167002670F36cf020Fd41cBc415A9CB5f");
export const fixed={chainId:Number(CHAIN_ID),factory:FACTORY,executor,treasury:TREASURY,usdt:TOKENS.USDT.address,wqki:TOKENS.WQKI.address};
const args=[fixed.factory,executor,fixed.treasury,fixed.usdt,fixed.wqki];
export async function unifiedTemplate(){
 const name="QKSwapUnifiedOrders",file="contracts/"+name+".sol";
 const a=compiledContract(compile({[file]:load(file)}),file,name);
 const refs=Object.values(a.immutableReferences);
 assert.equal(refs.length,args.length);
 const runtime=getBytes(a.deployedBytecode);
 refs.forEach((list,i)=>{
   assert.ok(list.length);
   for(const ref of list){
    assert.equal(ref.length,32);
    runtime.set(getBytes(zeroPadValue(args[i],32)),ref.start);
   }
 });
 const {data}=await new ContractFactory(a.abi,a.bytecode).getDeployTransaction(...args);
 return {abi:a.abi,init:data,initHash:keccak256(data),runtime:hexlify(runtime),runtimeHash:keccak256(runtime),fixed};
}
export async function unifiedRelease(){
 const m=JSON.parse(load("deployments/qki-unified.json"));
 const p=await unifiedTemplate();
 for(const k of Object.keys(fixed))assert.equal(m[k],fixed[k]);
 assert.equal(p.initHash,m.initHash);
 assert.equal(p.runtimeHash,m.runtimeHash);
 assert.ok(Number.isSafeInteger(m.deploymentBlock)&&m.deploymentBlock>0&&/^0x[0-9a-f]{64}$/.test(m.transactionHash));
 assert.equal(m.contractAddress,getAddress(m.contractAddress));
 return {abi:p.abi,config:m};
}
