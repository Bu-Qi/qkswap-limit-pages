// Compiled ONLY by the explicit, deployment-pinned production build.
import {config,quoteRelease,unifiedRelease} from "build:deployment";
import {Interface,keccak256,randomBytes,toQuantity,zeroPadValue} from "ethers";
import {CHAIN_ID,FACTORY,TREASURY,TOKENS,addressOf,units,missedLimit} from "./domain.js";
import {createReader,call,requirePair,limitABI,tokenABI,readToken,readableError} from "./chain.js";
import {checkLucDebit,liveTax} from "./tax.js";
import {coverage,planFunding,recheck,MAX_ALLOWANCE} from "./funding.js";
import {PoolHistory} from "./history.js";
import {requireSettlement,acrossBooks} from "./books.js";
import {quoteOrder} from "./pricing.js";
export const demo=false;
export const demoRef="";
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

const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const clock=()=>Math.floor(Date.now()/1000);

class Book {
 constructor(pin,abi,isQuote=false){
  this.pin=pin;this.abi=abi;this.isQuote=isQuote;
  this.tape=new PoolHistory();
  this.account=null;this.tokens=Object.values(TOKENS);this.orders=[];this.rewards=[];this.contract=pin.contractAddress;
  this.read=createReader(()=>this.account?window.ethereum:null);
  this.rpc=(method,params=[])=>window.ethereum.request({method,params});
 }
 topic(n){return this.abi.getEvent(n).topicHash}
 async guard(){
  if(!window.ethereum || !this.account || BigInt(await this.rpc("eth_chainId"))!==CHAIN_ID)throw Error("请在钱包中选择 QKI 主网");
  const accounts=await this.rpc("eth_accounts");
  if(!accounts.length || addressOf(accounts[0])!==this.account)throw Error("钱包已变更，请重新连接");
  if(keccak256(await this.rpc("eth_getCode",[this.contract,"latest"]))!==this.pin.runtimeHash)throw Error("合约字节码不一致");
 }
 async connect(){
  if(!window.ethereum)throw Error("请在支持 EVM 的 DApp 钱包浏览器打开");
  const acc=await this.rpc("eth_requestAccounts");
  if(BigInt(await this.rpc("eth_chainId"))!==CHAIN_ID)await this.rpc("wallet_switchEthereumChain",[{chainId:toQuantity(CHAIN_ID)}]);
  this.account=addressOf(acc[0]);
  try{
   await this.guard();
   for(const [key,v] of [["factory",FACTORY],["executor",this.pin.executor],["treasury",TREASURY]]){
    if((await call(this.rpc,this.abi,this.contract,key))[0]!==v)throw Error("限价合约参数不符");
   }
   window.ethereum.on?.("accountsChanged",()=>location.reload());window.ethereum.on?.("chainChanged",()=>location.reload());
   return this.account;
  }catch(e){this.account=null;throw e}
 }
 async token(address,read=this.read){
  const a=addressOf(address);
  let t=this.tokens.find(t=>t.address===a);
  if(t)return t;
  t=await readToken(read,a);
  t.symbol=t.symbol.replace(/[^\w.\-\u4e00-\u9fa5]/gu,"").slice(0,12)||"TOKEN";
  if(read===this.read)this.tokens.push(t);
  return t;
 }
 async balance(t){
  return this.account?(await call(this.read,tokenABI,t.address,"balanceOf",[this.account]))[0]:null;
 }
 taxReader(block,read=this.read){
  const cache=new Map();
  return (to,method,...args)=>{
   const key=[to,method,...args].join("/");
   if(!cache.has(key)){
    if(cache.size>=100)cache.clear();
    cache.set(key,call(read,taxABI,to,method,args,block).catch(e=>{cache.delete(key);throw e}));
   }
   return cache.get(key);
  };
 }
 async market(a,b,at,source=null,tape=this.tape){
  const read=source?.read??this.read;
  const block=at??(source?(await source.probe()).block.number:toQuantity(await read("eth_blockNumber")));
  const pair=await requirePair(read,a.address,b.address,block);
  const [[r0,r1],[t0]]=await Promise.all(["getReserves","token0"].map(k=>call(read,pairABI,pair,k,[],block)));
  if(t0!==a.address&&t0!==b.address)throw Error("交易池代币不匹配");
  const [rin,rout]=t0===a.address?[r0,r1]:[r1,r0];
  if(!rin||!rout)throw Error("直接交易池没有足够储备");
  return {pair,token0:t0,rin,rout,block,source,tape,taxRead:this.taxReader(block,read),spot:Number(units(rout,b.decimals))/Number(units(rin,a.decimals))};
 }
 history(m,...args){return (m.tape??this.tape).load(m,...args)}
 preview(o,market,manual) {
  return quoteOrder(o,market,liveTax(o,market,market.taxRead,manual));
 }
 // Read-only diagnostics for an existing order. No signing or broadcast.
 async inspect(o,market,lots) {
  const block=market.block;
  const [[state],[balance],[allowance]]=await Promise.all([
   call(this.read,this.abi,this.contract,"state",[o.id],block),
   call(this.read,tokenABI,o.tokenIn,"balanceOf",[o.maker],block),
   call(this.read,tokenABI,o.tokenIn,"allowance",[o.maker,this.contract],block)
  ]);
  if(state!==o.remaining+2n)return lots.map(()=>"订单已变更，请刷新");
  return Promise.all(lots.map(async ({part})=>{
   if(balance<part)return "卖出余额不足";
   if(allowance<part)return "可用授权不足";
   const data=this.abi.encodeFunctionData("fillOrder",[o,part,o.remaining]);
   try{
    const raw=await this.read("eth_call",[{from:this.pin.executor,to:this.contract,data,gas:toQuantity(625000),gasPrice:toQuantity(400000000000n)},block]);
    const [out]=this.abi.decodeFunctionResult("fillOrder",raw);
    return "试算通过，实收 "+units(out,o.to.decimals)+" "+o.to.symbol;
   }catch(e){
    let code;
    try{code=this.abi.parseError(e.data?.data??e.data??e.error?.data)?.name}catch{}
    return ({BelowLimit:missedLimit(o.from,o.to),Expired:"订单已到期",Stale:"订单已变更，请刷新",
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
 async ownFunding(asset,floor=0n,selectedBlock=null){
  const owner=this.account;
  if(!owner)throw Error("请先连接钱包");
  const block=selectedBlock??await this.rpc("eth_getBlockByNumber",["latest",false]);
  const height=BigInt(block.number),at=Number(BigInt(block.timestamp));
  if(height<BigInt(floor)||height<BigInt(this.pin.deploymentBlock)||Math.abs(at-clock())>120)
   throw Error("节点尚未同步，请稍后刷新");
  const tag=toQuantity(height);
  const [[balance],[allowance],logs]=await Promise.all([
   call(this.read,tokenABI,asset.address,"balanceOf",[owner],tag),
   call(this.read,tokenABI,asset.address,"allowance",[owner,this.contract],tag),
   this.logs(this.pin.deploymentBlock,Number(height),[this.topic("OrderPlaced"),null,zeroPadValue(owner,32)])
  ]);
  const placed=new Map();
  for(const l of logs){
   if(l.removed||addressOf(l.address)!==this.contract)continue;
   const {id,order}=this.abi.parseLog(l).args;
   if(order.maker===owner && order.tokenIn===asset.address && order.deadline>=BigInt(at))
    placed.set(id,order.toObject());
  }
  const entries=[...placed.entries()],orders=[];
  for(let i=0;i<entries.length;i+=8){
   const chunk=await Promise.all(entries.slice(i,i+8).map(async([id,o])=>{
    const [s]=await call(this.read,this.abi,this.contract,"state",[id],tag);
    if(!s)throw Error("订单索引未同步，请刷新");
    return {...o,remaining:s>2n?s-2n:0n};
   }));
   orders.push(...chunk);
  }
  if(this.account!==owner||(await this.rpc("eth_getBlockByNumber",[tag,false]))?.hash!==block.hash)
   throw Error("钱包或区块已变化，请刷新");
  return {...coverage(orders,owner,asset.address,at,balance,allowance),height,at,book:this.contract};
 }
 async funding(asset,floor=0n){
  const block=await this.rpc("eth_getBlockByNumber",["latest",false]);
  const [mine,...others]=await Promise.all([this,...this.peers].map(b=>b.ownFunding(asset,floor,block)));
  return acrossBooks(mine,others);
 }
 async ensureFunding(asset,review,report){
  if(review.book!==this.contract)throw Error("授权合约已变化");
  if(review.maximum&&(!this.unified||review.amount<=0n))throw Error("最大授权仅用于通用合约的新挂单");
  await this.guard();
  let snapshot=await this.funding(asset,review.height);
  let plan=recheck(snapshot,review);
  let cleared=false;
  const approve=async value=>{
   if(value===MAX_ALLOWANCE&&(!review.maximum||!this.unified))throw Error("请重新确认授权额度");
   report(value===MAX_ALLOWANCE?"请在钱包确认 "+asset.symbol+" 最大授权（不限当前余额）":
    value?"请确认授权总额 "+units(value,asset.decimals)+" "+asset.symbol:"请确认清零旧额度，完成下一次授权后原挂单可继续执行");
   const r=await this.submit(asset.address,tokenABI.encodeFunctionData("approve",[this.contract,value]));
   return BigInt(r.blockNumber);
  };
  try{
   if(plan.steps[0]===0n){
    const block=await approve(0n);
    cleared=true;
    snapshot=await this.funding(asset,block);
    plan=recheck(snapshot,review,true);
   }
   if(plan.target>snapshot.allowance){
    const block=await approve(plan.target);
    snapshot=await this.funding(asset,block);
   }
   const final=recheck(snapshot,review);
   if(snapshot.allowance<final.required)throw Error("授权仍不足，请核对钱包额度");
   return snapshot;
  }catch(error){
   if(cleared)throw Error("旧额度已清零，新额度尚未核实。请刷新并在“授权管理”检查或补足原挂单授权。"+readableError(error));
   throw error;
  }
 }
 async restore(asset,review,report){
  if(review.maximum||review.amount!==0n || !review.reserved || review.target!==review.reserved)throw Error("请重新核对原单授权");
  return this.ensureFunding(asset,review,report);
 }
 async revoke(asset,review){
  if(!this.unified||review.book!==this.contract||review.owner!==this.account||review.token!==asset.address)
   throw Error("请重新核对要撤销授权的账户、合约和代币");
  await this.guard();
  const getAllowance=async block=>(await call(this.rpc,tokenABI,asset.address,"allowance",[this.account,this.contract],block))[0];
  const prior=await getAllowance("latest");
  if(!prior)return;
  if(prior!==review.allowance)throw Error("额度已变化，请刷新后再撤销");
  const r=await this.submit(asset.address,tokenABI.encodeFunctionData("approve",[this.contract,0n]));
  if(await getAllowance(r.blockNumber)!==0n)throw Error("未能确认授权已撤销，请在钱包核对");
 }
 async place(o,from,to,duration,report,review){
  let allowanceIncreased=false;
  try{
   await this.guard();
   if(!this.unified)throw Error("旧合约仅供处理历史订单");
   const quote=requireSettlement(from.address,to.address);
   if([from.address,to.address,TOKENS.USDT.address,TOKENS.WQKI.address,FACTORY,...this.peers.map(b=>b.contract)].includes(o.referrer))
    throw Error("请选择有效的邀请人地址");
   if(from.address===quote && o.minFill<(o.referrer==="0x0000000000000000000000000000000000000000"?100n:500n))
    throw Error("最小拆单金额过低");
   if(o.maker!==this.account || o.tokenIn!==from.address || o.tokenOut!==to.address)throw Error("下单参数已变更");
   const pair=await requirePair(this.rpc,o.tokenIn,o.tokenOut);
   const [onchain]=await call(this.rpc,this.abi,this.contract,"feeTokenFor",[o.tokenIn,o.tokenOut]);
   if(onchain!==quote)throw Error("结算币与链上规则不符");
   if(o.referrer===pair || o.referrer===this.contract)throw Error("邀请人不能是交易池或合约");
   if(o.tokenIn===TOKENS.LUC.address){
    await checkLucDebit({...o,from,to,quoteFee:true},this.taxReader(toQuantity(await this.read("eth_blockNumber"))));
   }
   review??=planFunding(await this.funding(from),o.amountIn);
   if(review.amount!==o.amountIn||review.owner!==o.maker||review.token!==o.tokenIn)throw Error("授权预览已变化，请刷新");
   const snapshot=await this.ensureFunding(from,review,report);
   allowanceIncreased=snapshot.allowance>review.allowance;
   const head=await this.rpc("eth_getBlockByNumber",["latest",false]);
   if(BigInt(head.number)<snapshot.height||Math.abs(Number(BigInt(head.timestamp))-clock())>120)throw Error("节点时间异常");
   const order={...o,deadline:Number(BigInt(head.timestamp))+duration,salt:BigInt(toQuantity(randomBytes(16)))};
   report("请在钱包确认挂单");
   const receipt=await this.submit(this.contract,this.abi.encodeFunctionData("placeOrder",[order]));
   return {id:receipt.transactionHash};
  }catch(e){
   const notice=allowanceIncreased?"授权已生效，挂单尚未确认。请先核对订单，若不再需要可在授权管理中撤销。":"";
   throw Error(notice+readableError(e));
  }
 }
 async cancel(o){
  if(o.maker!==this.account)throw Error("仅下单钱包可撤单");
  try{await this.submit(this.contract,this.abi.encodeFunctionData("cancelOrder",[o]))}catch(e){throw Error(readableError(e))}
 }
 async logs(start,end,topics,read=this.read){
  if(start>end)return [];
  try{
   const rows=await read("eth_getLogs",[{address:this.contract,fromBlock:toQuantity(start),toBlock:toQuantity(end),topics}]);
   if(read!==this.read&&(!Array.isArray(rows)||rows.length>=1000))
    throw Object.assign(Error("节点未返回完整的历史日志"),{code:-32005});
   return rows;
  }catch(e){
   if(end-start<1000||read!==this.read&&![-32000,-32002,-32005].includes(e.code))throw e;
   const mid=Math.floor((start+end)/2);
   return [...await this.logs(start,mid,topics,read),...await this.logs(mid+1,end,topics,read)];
  }
 }
 async sync(source,valid=()=>true){
  if(!this.account)return;
  const read=source?.read??this.read;
  const top=source?(await source.probe()).block:null;
  const head=Number(BigInt(top?.number??await read("eth_blockNumber")));
  if(!Number.isSafeInteger(head)||head<this.pin.deploymentBlock)throw Error("节点高度落后");
  if(top&&keccak256(await read("eth_getCode",[this.contract,top.number]))!==this.pin.runtimeHash)throw Error("限价合约代码校验失败");
  const me=zeroPadValue(this.account,32);
  const from=this.pin.deploymentBlock;
  const [a,b]=await Promise.all([this.logs(from,head,[this.topic("OrderPlaced"),null,me],read),this.logs(from,head,[this.topic("OrderPlaced"),null,null,me],read)]);
  const placed=new Map();
  for(const l of [...a,...b]){
   if(l.removed || addressOf(l.address)!==this.contract)continue;
   const e=this.abi.parseLog(l).args;
   const o=e.order.toObject();
   placed.set(e.id,{...o,id:e.id,book:this.contract,quoteFee:this.isQuote,deadline:Number(o.deadline),hash:l.transactionHash,remaining:o.amountIn,received:0n,fills:[]});
  }
  const ids=[...placed.keys()];
  const rewards=[];
  for(let i=0;i<ids.length;i+=30){
   const events=await this.logs(from,head,[[this.topic("OrderFilled"),this.topic("OrderCancelled")],ids.slice(i,i+30)],read);
   for(const l of events){
    if(l.removed||addressOf(l.address)!==this.contract)continue;
    const {name,args}=this.abi.parseLog(l);const o=placed.get(args.id);if(!o)continue;
    if(name==="OrderCancelled"){o.cancelled=true;continue}
    o.remaining=args.remaining;o.received+=args.netOut;
    o.fills.push({part:args.part,out:args.netOut,fee:args.fee,reward:args.reward,feeToken:this.isQuote?args.feeToken:o.tokenIn,hash:l.transactionHash});
    if(o.referrer===this.account)rewards.push({source:this.label,book:this.contract,token:this.isQuote?args.feeToken:o.tokenIn,amount:args.reward,hash:l.transactionHash,accrued:this.isQuote});
   }
  }
  const alloc=async addr=>this.token(addr,read).catch(()=>({address:addr,decimals:0,symbol:"原始单位"}));
  const mine=[...placed.values()].filter(o=>o.maker===this.account).reverse();
  for(const o of mine){
   [o.from,o.to]=await Promise.all([alloc(o.tokenIn),alloc(o.tokenOut)]);
   for(const fill of o.fills)fill.feeAsset=await alloc(fill.feeToken);
   const [s]=await call(read,this.abi,this.contract,"state",[o.id],toQuantity(head));
   if(s===0n)throw Error("订单索引同步中，请稍后刷新");
   o.cancelled=s===2n;o.remaining=s===1n?0n:s>2n?s-2n:o.remaining;
  }
  for(const r of rewards)r.asset=await alloc(r.token);
  if(top&&(await read("eth_getBlockByNumber",[top.number,false])).hash!==top.hash)throw Error("同步期间区块有变化");
  if(valid()){this.orders=mine;this.rewards=rewards}
 }
}

// Separate contract IDs, allowances and logs; share the maker's token balance.
export class Desk {
 constructor(){
  if(!quoteRelease||!unifiedRelease)throw Error("尚未配置通用合约或历史 CCT 合约，不能开放新单");
  this.old=new Book(config,limitABI);
  this.cct=new Book(quoteRelease.config,new Interface(quoteRelease.abi),true);
  this.current=new Book(unifiedRelease.config,new Interface(unifiedRelease.abi),true);
  this.current.unified=true;
  this.books=[this.old,this.cct,this.current];
  if(new Set(this.books.map(b=>addressOf(b.contract))).size!==3)throw Error("合约地址重复");
  this.books.forEach((b,i)=>{
   b.label=["普通旧单","CCT 旧单","通用新单"][i];
   b.peers=this.books.filter(other=>other!==b);
  });
  this.orders=[];this.rewards=[];
 }
 get account(){return this.old.account}
 get contract(){return this.current.contract}
 get tokens(){return this.old.tokens}
 contractFor(a,b){return this.pick(a,b).contract}
 pick(a,b){requireSettlement(a?.address,b?.address);return this.current}
 byAddress(address){
  const b=this.books.find(x=>x.contract===address);
  if(!b)throw Error("订单合约未知");
  return b;
 }
 async connect(){
  const account=await this.old.connect();
  for(const b of [this.cct,this.current])b.account=account;
  return account;
 }
 token(...a){return this.old.token(...a)}
 balance(...a){return this.old.balance(...a)}
 setMarketSource(source){this.marketSource=source;this.marketTape=new PoolHistory(source.batch)}
 setHistorySource(source){this.orderSource=source;this.syncTicket=(this.syncTicket??0)+1}
 market(a,b,at,reference){return this.old.market(a,b,at,reference?.source??this.marketSource,reference?.tape??this.marketTape)}
 history(...a){return this.old.history(...a)}
 async preview(o,m,manual){
  const b=o.book?this.byAddress(o.book):this.pick(o.from,o.to);
  const feeCarry=b.isQuote&&o.id?(await call(m.source?.read??b.read,b.abi,b.contract,"feeCarry",[o.id],m.block))[0]:0n;
  return b.preview({...o,quoteFee:b.isQuote,feeCarry},m,manual);
 }
 inspect(o,...a){return this.byAddress(o.book).inspect(o,...a)}
 async funding(a,b,address){return (address?this.byAddress(address):this.pick(a,b)).funding(a)}
 restore(a,review,report){return this.byAddress(review.book).restore(a,review,report)}
 revoke(a,review){return this.current.revoke(a,review)}
 async place(o,a,b,...p){return this.pick(a,b).place(o,a,b,...p)}
 cancel(o){return this.byAddress(o.book).cancel(o)}
 async sync(){
  const ticket=this.syncTicket=(this.syncTicket??0)+1;
  const valid=()=>this.syncTicket===ticket;
  const results=await Promise.allSettled(this.books.map(b=>b.sync(this.orderSource,valid)));
  if(!valid())return;
  this.orders=this.books.flatMap(b=>b.orders);this.rewards=this.books.flatMap(b=>b.rewards);
  this.failedBooks=this.books.filter((_,i)=>results[i].status==="rejected");
  this.syncWarning=this.failedBooks.map(b=>b.label).join("、");
 }
 rewardPage(history=false){
  const target=history?this.cct:this.current;
  const books=history?[this.cct,this.old]:[this.current];
  return {
   target:target.contract,
   records:this.rewards.filter(r=>books.some(b=>r.book===b.contract)),
   warning:books.filter(b=>this.failedBooks?.includes(b)).map(b=>b.label).join("、")
  };
 }
 async claimables(address){
  if(!this.account)return [];
  const books=[this.current,this.cct].filter(b=>address===undefined||b.contract===address);
  if(!books.length)throw Error("不支持该领取来源");
  const rows=await Promise.all(books.map(async b=>{
   const data=asset=>({book:b.contract,source:b.label,asset});
   const assets=[TOKENS.USDT,TOKENS.WQKI];
   try{await b.guard()}catch{return assets.map(t=>({...data(t),unavailable:true}))}
   return Promise.all(assets.map(async asset=>{
    try{
     const [amount]=await call(b.rpc,b.abi,b.contract,"claimable",[asset.address,this.account]);
     return {...data(asset),amount};
    }catch{return {...data(asset),unavailable:true}}
   }));
  }));
  return rows.flat();
 }
 async claim(asset,address){
  const b=this.byAddress(address);
  if(!b.isQuote||![TOKENS.USDT.address,TOKENS.WQKI.address].includes(asset.address))throw Error("不支持该领取币种或来源");
  await b.guard();
  const [amount]=await call(b.rpc,b.abi,b.contract,"claimable",[asset.address,this.account]);
  if(!amount)throw Error("该币种当前没有可领取余额");
  return b.submit(b.contract,b.abi.encodeFunctionData("claim",[asset.address]));
 }
}
