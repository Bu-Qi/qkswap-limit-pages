// Compiled ONLY by the explicit, deployment-pinned production build.
import {config} from "build:deployment";
import {Interface,keccak256,randomBytes,toQuantity,zeroPadValue} from "ethers";
import {CHAIN_ID,FACTORY,TREASURY,TOKENS,addressOf,approvalSteps,unexpired,units} from "./domain.js";
import {createReader,call,checkDeployment,requirePair,limitABI,tokenABI,readToken,readableError} from "./chain.js";
import {checkLucDebit,liveTax} from "./tax.js";
import {quoteOrder} from "./pricing.js";
export const demo=false;
export const demoRef="";
const target=config.contractAddress;
const pairABI=new Interface(["function getReserves() view returns(uint112,uint112,uint32)","function token0() view returns(address)"]);
const taxABI=new Interface([
 "function transfer_fee(address,uint256) view returns(uint256)",
 "function whitelist(address) view returns(bool)",
 "function power(address) view returns(uint256)",
 "function implementation() view returns(address)",
 "function zeroPowerFeePair() view returns(address)",
 "function feeSettlementEnabled() view returns(bool)",
 "function feeSettlementThreshold() view returns(uint256)",
 "function previewSellFeeReserves(address,address,uint256) view returns(uint256,uint256)"
]);
const logTopic=n=>limitABI.getEvent(n).topicHash;
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const clock=()=>Math.floor(Date.now()/1000);
export class Desk {
 constructor(){
  this.account=null;this.tokens=Object.values(TOKENS);this.orders=[];this.rewards=[];this.contract=target;
  this.read=createReader(()=>this.account?window.ethereum:null);
  this.rpc=(method,params=[])=>window.ethereum.request({method,params});
 }
 async guard(){
  if(!window.ethereum || !this.account || BigInt(await this.rpc("eth_chainId"))!==CHAIN_ID)throw Error("请在钱包中选择 QKI 主网");
  const accounts=await this.rpc("eth_accounts");
  if(!accounts.length || addressOf(accounts[0])!==this.account)throw Error("钱包已变更，请重新连接");
  await checkDeployment(this.rpc);
  if(keccak256(await this.rpc("eth_getCode",[target,"latest"]))!==config.runtimeHash)throw Error("合约字节码不一致");
 }
 async connect(){
  if(!window.ethereum)throw Error("请在支持 EVM 的 DApp 钱包浏览器打开");
  const acc=await this.rpc("eth_requestAccounts");
  if(BigInt(await this.rpc("eth_chainId"))!==CHAIN_ID)await this.rpc("wallet_switchEthereumChain",[{chainId:toQuantity(CHAIN_ID)}]);
  this.account=addressOf(acc[0]);
  try{
   await this.guard();
   for(const [key,v] of [["factory",FACTORY],["executor",config.executor],["treasury",TREASURY]]){
    if((await call(this.rpc,limitABI,target,key))[0]!==v)throw Error("限价合约参数不符");
   }
   window.ethereum.on?.("accountsChanged",()=>location.reload());window.ethereum.on?.("chainChanged",()=>location.reload());
   return this.account;
  }catch(e){this.account=null;throw e}
 }
 async token(address){
  const a=addressOf(address);
  let t=this.tokens.find(t=>t.address===a);
  if(t)return t;
  t=await readToken(this.read,a);
  t.symbol=t.symbol.replace(/[^\w.\-\u4e00-\u9fa5]/gu,"").slice(0,12)||"TOKEN";
  this.tokens.push(t);return t;
 }
 async balance(t){
  return this.account?(await call(this.read,tokenABI,t.address,"balanceOf",[this.account]))[0]:null;
 }
 taxReader(block){
  const cache=new Map();
  return (to,method,...args)=>{
   const key=[to,method,...args].join("/");
   if(!cache.has(key)){
    if(cache.size>=100)cache.clear();
    cache.set(key,call(this.read,taxABI,to,method,args,block).catch(e=>{cache.delete(key);throw e}));
   }
   return cache.get(key);
  };
 }
 async market(a,b){
  const block=toQuantity(await this.read("eth_blockNumber"));
  const pair=await requirePair(this.read,a.address,b.address,block);
  const [[r0,r1],[t0]]=await Promise.all(["getReserves","token0"].map(k=>call(this.read,pairABI,pair,k,[],block)));
  if(t0!==a.address&&t0!==b.address)throw Error("交易池代币不匹配");
  const [rin,rout]=t0===a.address?[r0,r1]:[r1,r0];
  if(!rin||!rout)throw Error("直接交易池没有足够储备");
  return {pair,rin,rout,block,taxRead:this.taxReader(block),spot:Number(units(rout,b.decimals))/Number(units(rin,a.decimals))};
 }
 preview(o,market,manual) {
  return quoteOrder(o,market,liveTax(o,market,market.taxRead,manual));
 }
 // Read-only diagnostics for an existing order. No signing or broadcast.
 async inspect(o,market,lots) {
  const block=market.block;
  const [[state],[balance],[allowance]]=await Promise.all([
   call(this.read,limitABI,target,"state",[o.id],block),
   call(this.read,tokenABI,o.tokenIn,"balanceOf",[o.maker],block),
   call(this.read,tokenABI,o.tokenIn,"allowance",[o.maker,target],block)
  ]);
  if(state!==o.remaining+2n)return lots.map(()=>"订单已变更，请刷新");
  return Promise.all(lots.map(async ({part})=>{
   if(balance<part)return "卖出余额不足";
   if(allowance<part)return "可用授权不足";
   const data=limitABI.encodeFunctionData("fillOrder",[o,part,o.remaining]);
   try{
    const raw=await this.read("eth_call",[{from:config.executor,to:target,data,gas:toQuantity(625000),gasPrice:toQuantity(400000000000n)},block]);
    const [out]=limitABI.decodeFunctionResult("fillOrder",raw);
    return "试算通过，实收 "+units(out,o.to.decimals)+" "+o.to.symbol;
   }catch(e){
    let code;
    try{code=limitABI.parseError(e.data?.data??e.data??e.error?.data)?.name}catch{}
    return ({BelowLimit:"实收低于限价",Expired:"订单已到期",Stale:"订单已变更，请刷新",
     InvalidPart:"拆单数量不符",InvalidPair:"交易池异常",TransferFailed:"转账失败或额外扣款"})[code]??"未能确认，请稍后刷新";
   }
  }));
 }
 async submit(to,data){
  await this.guard();
  const tx={from:this.account,to,data,value:"0x0",gasPrice:toQuantity(400000000000n)};
  const est=BigInt(await this.rpc("eth_estimateGas",[tx]));
  tx.gas=toQuantity((est*120n+99n)/100n);
  if(BigInt(tx.gas)>400000n)throw Error("Gas 预估过高，已停止请求");
  await this.guard();
  const hash=await this.rpc("eth_sendTransaction",[tx]);
  for(let i=0;i<80;i++){
   const r=await this.rpc("eth_getTransactionReceipt",[hash]);
   if(r){if(BigInt(r.status)!==1n)throw Error("交易已回滚");return r}
   await sleep(2000);
  }
  throw Error("交易仍待确认，请先核查交易记录，勿重复提交。"+hash);
 }
 async place(o,from,to,duration,report){
  try{
   await this.guard();
   if(o.maker!==this.account || o.tokenIn!==from.address || o.tokenOut!==to.address)throw Error("下单参数已变更");
   await this.sync();
   const pair=await requirePair(this.rpc,o.tokenIn,o.tokenOut);
   if(o.referrer===pair || o.referrer===target)throw Error("邀请人不能是交易池或合约");
   const [old]=await call(this.rpc,tokenABI,o.tokenIn,"allowance",[o.maker,target]);
   const reserved=this.orders.filter(x=>x.tokenIn===o.tokenIn&&unexpired(x,clock())).reduce((a,b)=>a+b.remaining,0n);
   const needed=reserved+o.amountIn;
   if(needed>await this.balance(from))throw Error("余额不足以覆盖已有挂单和本次挂单");
   if(old<needed && reserved>0n)throw Error("旧单占用授权。请先处理同币种挂单，避免重复授权");
   if(o.tokenIn===TOKENS.LUC.address){
    await checkLucDebit(o,this.taxReader(toQuantity(await this.read("eth_blockNumber"))));
   }
   for(const value of approvalSteps(old,needed)){
    report(value?"请在钱包确认授权数量":"请在钱包确认清零旧授权");
    await this.submit(o.tokenIn,tokenABI.encodeFunctionData("approve",[target,value]));
   }
   if((await call(this.rpc,tokenABI,o.tokenIn,"allowance",[o.maker,target]))[0]<needed)throw Error("授权不足，请检查钱包");
   const head=await this.rpc("eth_getBlockByNumber",["latest",false]);
   if(Math.abs(Number(BigInt(head.timestamp))-clock())>120)throw Error("节点时间异常");
   const order={...o,deadline:Number(BigInt(head.timestamp))+duration,salt:BigInt(toQuantity(randomBytes(16)))};
   report("请在钱包确认挂单");
   const receipt=await this.submit(target,limitABI.encodeFunctionData("placeOrder",[order]));
   return {id:receipt.transactionHash};
  }catch(e){throw Error(readableError(e))}
 }
 async cancel(o){
  if(o.maker!==this.account)throw Error("仅下单钱包可撤单");
  try{await this.submit(target,limitABI.encodeFunctionData("cancelOrder",[o]))}catch(e){throw Error(readableError(e))}
 }
 async logs(start,end,topics){
  if(start>end)return [];
  try{
   return await this.read("eth_getLogs",[{address:target,fromBlock:toQuantity(start),toBlock:toQuantity(end),topics}]);
  }catch(e){
   if(end-start<1000)throw e;
   const mid=Math.floor((start+end)/2);
   return [...await this.logs(start,mid,topics),...await this.logs(mid+1,end,topics)];
  }
 }
 async sync(){
  if(!this.account)return;
  const head=Number(BigInt(await this.read("eth_blockNumber")));
  const me=zeroPadValue(this.account,32);
  const from=config.deploymentBlock;
  const [a,b]=await Promise.all([this.logs(from,head,[logTopic("OrderPlaced"),null,me]),this.logs(from,head,[logTopic("OrderPlaced"),null,null,me])]);
  const placed=new Map();
  for(const l of [...a,...b]){
   if(l.removed || addressOf(l.address)!==target)continue;
   const e=limitABI.parseLog(l).args;
   const o=e.order.toObject();
   placed.set(e.id,{...o,id:e.id,deadline:Number(o.deadline),hash:l.transactionHash,remaining:o.amountIn,received:0n,fills:[]});
  }
  const ids=[...placed.keys()];
  const rewards=[];
  for(let i=0;i<ids.length;i+=30){
   const events=await this.logs(from,head,[[logTopic("OrderFilled"),logTopic("OrderCancelled")],ids.slice(i,i+30)]);
   for(const l of events){
    if(l.removed||addressOf(l.address)!==target)continue;
    const {name,args}=limitABI.parseLog(l);const o=placed.get(args.id);if(!o)continue;
    if(name==="OrderCancelled"){o.cancelled=true;continue}
    o.remaining=args.remaining;o.received+=args.netOut;
    o.fills.push({part:args.part,out:args.netOut,fee:args.fee,reward:args.reward,hash:l.transactionHash});
    if(o.referrer===this.account)rewards.push({token:o.tokenIn,amount:args.reward,hash:l.transactionHash});
   }
  }
  const alloc=async addr=>this.token(addr).catch(()=>({address:addr,decimals:0,symbol:"原始单位"}));
  const mine=[...placed.values()].filter(o=>o.maker===this.account).reverse();
  for(const o of mine){
   [o.from,o.to]=await Promise.all([alloc(o.tokenIn),alloc(o.tokenOut)]);
   const [s]=await call(this.read,limitABI,target,"state",[o.id]);
   if(s===0n)throw Error("订单索引同步中，请稍后刷新");
   o.cancelled=s===2n;o.remaining=s===1n?0n:s>2n?s-2n:o.remaining;
  }
  for(const r of rewards)r.asset=await alloc(r.token);
  this.orders=mine;this.rewards=rewards;
 }
}
