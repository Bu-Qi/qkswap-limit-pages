import { join } from "node:path";
import { getAddress, keccak256, toQuantity, Interface, parseEther, parseUnits, Transaction } from "ethers";
import { CHAIN_ID, errorLabel, gasFor, orderInterface as abi, readJson, saveJson } from "./protocol.mjs";

const token = new Interface(["function balanceOf(address) view returns(uint256)","function allowance(address,address) view returns(uint256)"]);
const topics = ["OrderPlaced","OrderFilled","OrderCancelled"].map(n=>abi.getEvent(n).topicHash);
const min = (a,b)=>a<b?a:b;
const stringify = v=>typeof v==="bigint" ? v.toString() : v;
export const dayCN = sec=>new Date((Number(sec)+28800)*1000).toISOString().slice(0,10);

import {findPart} from "./search.mjs";
export {findPart};

export class OrderWatcher {
  constructor({provider,contract,signer,config,deployment,log=()=>{}}) {
    Object.assign(this,{provider,contract,signer,config,deployment,log});
    this.executor=getAddress(config.executorAddress);
    this.target=getAddress(deployment.contractAddress);
    if(signer && (getAddress(signer.address)!==this.executor || config.broadcast!==true))throw Error("Live mode not approved");
    this.file=join(config.stateDir,"watch-state.json");
    const identity={contract:this.target,executor:this.executor,chainId:Number(CHAIN_ID)};
    this.state=readJson(this.file,{...identity,cursor:null,orders:{},pending:null,spent:{},retry:{}});
    for(const [k,v] of Object.entries(identity))if(this.state[k]!==v)throw Error("Different wallet or deployment");
    this.position=0; this.lastHead="";this.lastAttempt=0;
    const price=parseUnits(String(config.gasPriceGwei),"gwei");
    if(signer && (!config.fillCapQki || !config.dailyCapQki))throw Error("Set live caps before signing");
    this.cap=parseEther(String(config.fillCapQki ?? "0.4"));
    this.budget=parseEther(String(config.dailyCapQki ?? "0"));
    if(price<=0n || this.cap<=0n || (signer && this.budget<=0n) || !(config.confirmations>=1) || !(config.maxOrdersPerBlock>0))throw Error("Invalid budgets or limits");
    this.simGas=toQuantity(this.cap/price);
  }
  save(){ saveJson(this.file,this.state); }
  block(n){return this.provider.send("eth_getBlockByNumber",[n==="latest"?n:toQuantity(n),false]);}
  async syncOrders(head) {
    const s=this.state;
    if(s.cursor && (await this.block(s.cursor.number))?.hash!==s.cursor.hash){
      s.cursor=null;s.orders={};s.retry={};this.position=0;this.save();this.log("index-rewound");
    }
    let start=s.cursor?s.cursor.number+1:this.deployment.deploymentBlock;
    for(let chunk=0;chunk<8 && start<=head;chunk++) {
      const end=Math.min(head,start+499);
      const check=await this.block(end);
      if(!check)return false;
      const logs=await this.provider.getLogs({address:this.target,fromBlock:start,toBlock:end,topics:[topics]});
      if((await this.block(end))?.hash!==check.hash || logs.some(l=>l.removed))return false;
      const next={...s.orders};
      logs.sort((a,b)=>a.blockNumber-b.blockNumber || a.index-b.index);
      for(const l of logs){
        const {name,args}=abi.parseLog(l);
        if(name==="OrderPlaced") next[args.id]=args.order.toArray().map(stringify);
        else if(name==="OrderCancelled"||args.remaining===0n)delete next[args.id];
      }
      for(const [id,o] of Object.entries(next))if(BigInt(o[7])<BigInt(check.timestamp))delete next[id];
      for(const id of Object.keys(s.retry))if(!next[id])delete s.retry[id];
      s.orders=next;s.cursor={number:end,hash:check.hash};this.save();
      start=end+1;
    }
    return start>head;
  }
  async plan(id,o,number) {
    const tag=toQuantity(number);
    const read=async(m,p)=>{
      const data=token.encodeFunctionData(m,p);
      const result=await this.provider.send("eth_call",[{to:o[1],data,gas:"0x186a0"},tag]);
      return token.decodeFunctionResult(m,result)[0];
    };
    const [state,balance,allowance]=await Promise.all([
      this.contract.state(id,{blockTag:number}),read("balanceOf",[o[0]]),read("allowance",[o[0],this.target])
    ]);
    if(state<=2n)return null;
    const remaining=state-2n;
    const request=size=>({to:this.target,from:this.executor,data:abi.encodeFunctionData("fillOrder",[o,size,remaining])});
    const selected=await findPart(remaining,BigInt(o[6]),min(allowance,balance),async size=>{
      try {
        const result=await this.provider.send("eth_call",[{...request(size),gas:this.simGas,gasPrice:toQuantity(parseUnits(String(this.config.gasPriceGwei),"gwei"))},tag]);
        const [out]=abi.decodeFunctionResult("fillOrder",result);
        return out*BigInt(o[4])>=BigInt(o[5])*size?out:0n;
      } catch(e) {
        if(e.code==="CALL_EXCEPTION" || /revert|invalid opcode|out of gas/i.test(e.message))return 0n;
        throw e;
      }
    });
    return selected && {...selected,request:request(selected.size)};
  }
  async broadcast(p) {
    const tx=Transaction.from(p.raw);
    if(!this.signer || tx.type!==0 || tx.nonce!==p.nonce || tx.from!==this.executor || tx.to!==this.target || tx.hash!==p.hash || tx.chainId!==CHAIN_ID ||
       tx.value!==0n || !tx.data.startsWith(abi.getFunction("fillOrder").selector) || tx.gasPrice*tx.gasLimit>this.cap ||
       tx.gasPrice!==parseUnits(String(this.config.gasPriceGwei),"gwei"))throw Error("Transaction guard");
    const currentDay=dayCN(BigInt((await this.block("latest")).timestamp));
    if (BigInt(this.state.spent[currentDay]??0)+tx.gasPrice*tx.gasLimit>this.budget)throw Error("Daily budget reached");
    this.lastAttempt=Date.now();
    try {
      await this.provider.broadcastTransaction(p.raw);
      this.log("fill-submitted",{id:p.id,hash:p.hash,part:p.part});
    }catch(e){this.log("broadcast-uncertain",{id:p.id,hash:p.hash,error:errorLabel(e)})}
  }
  async reconcile(head) {
    const p=this.state.pending;
    const receipt=await this.provider.getTransactionReceipt(p.hash);
    if(receipt) {
      if(head-receipt.blockNumber+1<this.config.confirmations)return;
      const block=await this.block(receipt.blockNumber);
      if(block?.hash!==receipt.blockHash)return;
      const cost=receipt.gasUsed*BigInt(p.gasPrice);
      const mined=dayCN(BigInt(block.timestamp));
      // Charge the receipt day, including reverts. One in-flight tx at a time.
      this.state.spent[mined]=(BigInt(this.state.spent[mined]??0)+cost).toString();
      if(receipt.status!==1) {
        const failures=(this.state.retry[p.id]?.failures??0)+1;
        this.state.retry[p.id]={failures,next:head+Math.min(360,2**Math.min(failures,9))};
      }else delete this.state.retry[p.id];
      this.state.pending=null;
      try {this.save()} catch(error) {this.state=readJson(this.file);throw error}
      this.log(receipt.status===1?"fill-confirmed":"fill-reverted",{id:p.id,hash:p.hash,gas:receipt.gasUsed.toString(),costWei:cost.toString()});
      return;
    }
    if(!this.signer || Date.now()-this.lastAttempt<30000)return;
    const nonce=await this.provider.getTransactionCount(this.executor,"latest");
    if(nonce!==p.nonce || Date.now()-p.created>120000) {
      this.lastAttempt=Date.now();this.log("reconcile-required",{id:p.id,hash:p.hash});return;
    }
    if(!await this.provider.getTransaction(p.hash)){
      const tx=Transaction.from(p.raw);
      await this.provider.call({to:this.target,from:this.executor,data:tx.data,gasLimit:tx.gasLimit,gasPrice:tx.gasPrice});
      await this.broadcast(p);
    }
  }
  async sendFill(id,plan,block) {
    if(this.state.pending)throw Error("Pending transaction");
    const [terms,nonce,confirmed,balance]=await Promise.all([
      gasFor(this.provider,plan.request,this.config),this.provider.getTransactionCount(this.executor,"pending"),
      this.provider.getTransactionCount(this.executor,"latest"),this.provider.getBalance(this.executor)
    ]);
    const day=dayCN(BigInt(block.timestamp));
    const maxCost=terms.gasLimit*terms.gasPrice;
    if(nonce!==confirmed || balance<maxCost || maxCost+BigInt(this.state.spent[day]??0)>this.budget){
      this.log("gas-or-nonce-hold",{id,day});return false;
    }
    if((await this.block("latest"))?.hash!==block.hash)return false;
    const {to,data}=plan.request;
    const raw=await this.signer.signTransaction({to,data,...terms,chainId:CHAIN_ID,nonce});
    const p={id,nonce,raw,created:Date.now(),hash:keccak256(raw),part:String(plan.size),gasPrice:String(terms.gasPrice)};
    this.state.pending=p;
    try { this.save() } catch (error) { this.state.pending=null; throw error }
    await this.broadcast(p);
    return true;
  }
  async tick() {
    const block=await this.block("latest");
    const head=Number(BigInt(block.number));
    if(this.state.pending){await this.reconcile(head);if(this.state.pending)return}
    if(this.lastHead===block.hash || !(await this.syncOrders(head)))return;
    this.lastHead=block.hash;
    if(this.state.cursor?.hash!==block.hash)return;
    if(this.signer && (Math.abs(Date.now()/1000-Number(BigInt(block.timestamp)))>120 ||
      BigInt(await this.provider.send("eth_chainId",[]))!==CHAIN_ID)){this.log("unhealthy-chain");return}
    const ids=Object.keys(this.state.orders);
    let checked=0;
    while(checked++<Math.min(ids.length,this.config.maxOrdersPerBlock)){
      const id=ids[this.position++%ids.length];
      if(this.state.retry[id]?.next>head)continue;
      try{
        const plan=await this.plan(id,this.state.orders[id],head);
        if(!plan)continue;
        this.log("limit-met",{id,block:head,part:String(plan.size),received:String(plan.received),live:!!this.signer});
        if(this.signer && await this.sendFill(id,plan,block))break;
      }catch(e){
        if(this.state.pending)throw e;
        this.log("order-skipped",{id,error:errorLabel(e)});
      }
    }
    if(head%30===0)this.log("health",{block:head,active:ids.length});
  }
}
