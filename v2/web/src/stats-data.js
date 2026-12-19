import {units,priceOf,pricePair,unitPrice} from "./domain.js";
import {cctFeeToken,settlementToken} from "./books.js";

export const labels={all:"全部挂单",open:"待成交",waiting:"未成交",partial:"部分成交",filled:"已成交",cancelled:"已撤单",expired:"已到期"};
export const matches=(o,key)=>key==="all"||key===o.status||(key==="open"&&o.active);
export const fundingKey=o=>o.maker+"/"+o.tokenIn;
export const pairKey=o=>o.tokenIn+"/"+o.tokenOut;
export const pairName=o=>o.from.symbol+" → "+o.to.symbol;
export const quantity=(n,t)=>t.decimals==null?String(n):units(n,t.decimals);
export const netPrice=o=>o.from.decimals==null||o.to.decimals==null?"—":priceOf(o,o.from,o.to);
export function executionPrice(o,part=o.sold,out=o.received){
 return !part||!out||o.from.decimals==null||o.to.decimals==null?"":unitPrice(part,out,o.from,o.to);
}
export function fmtTime(t){
 if(t==null)return "—";
 const local=Number(t)+28800;
 if(local>253402300799)return "远期（时间戳 "+String(t)+"）";
 return new Date(local*1000).toISOString().slice(0,19).replace("T"," ");
}

// An order may be filled several times before cancellation or expiry.
// Keep the unsold portion of closed orders separate from the live book.
export function project(events,now,quoteFee=false,unified=false){
 const map=new Map(),seen=new Map();
 for(const e of [...events].sort((a,b)=>a.block-b.block||a.index-b.index)){
  const key=e.block+"/"+e.index;
  if(seen.has(key)){
   const prev=seen.get(key);
   if(e.id!==prev.id||e.kind!==prev.kind||e.hash!==prev.hash)throw Error("区块日志冲突");
   continue;
  }
  seen.set(key,e);
  if(e.kind==="OrderPlaced"){
   if(map.has(e.id))throw Error("挂单编号重复");
   const resolve=unified?settlementToken:cctFeeToken;
   const feeToken=quoteFee?resolve(e.order.tokenIn,e.order.tokenOut):e.order.tokenIn;
   if(!feeToken)throw Error("交易对与结算规则不匹配");
   map.set(e.id,{...e.order,id:e.id,quoteFee,feeToken,placed:e,remaining:e.order.amountIn,sold:0n,received:0n,
    fee:0n,reward:0n,deadline:Number(e.order.deadline),fills:[],cancel:null});
   continue;
  }
  const o=map.get(e.id);
  if(!o||o.cancel||!o.remaining)throw Error("缺少对应挂单或交易顺序异常");
  if(e.kind==="OrderFilled"){
   if(e.part<=0n||e.part>o.remaining||e.reward>e.fee||quoteFee&&e.feeToken!==o.feeToken)
    throw Error("成交日志或费用币种异常");
   o.fills.push(e);o.sold+=e.part;o.received+=e.netOut;o.remaining-=e.part;
   o.fee+=e.fee;o.reward+=e.reward;
  }else if(e.kind==="OrderCancelled")o.cancel=e;
  else throw Error("未知订单事件");
  if(o.remaining!==e.remaining)throw Error("未成交数量与链上日志不符");
 }
 return [...map.values()].reverse().map(o=>{
  const status=o.cancel?"cancelled":o.remaining===0n?"filled":o.deadline<now?"expired":o.sold?"partial":"waiting";
  const active=status==="waiting"||status==="partial";
  return {...o,status,active,pending:active?o.remaining:0n,platform:o.fee-o.reward};
 });
}

export function assertState(o,state){
 const expected=o.cancel?2n:o.remaining===0n?1n:o.remaining+2n;
 if(expected!==state)throw Error("订单状态与事件不一致，需重新同步");
}
export function fundingGroups(orders){
 const groups=new Map();
 for(const o of orders.filter(o=>o.active)){
  const key=fundingKey(o);
  const g=groups.get(key)??{maker:o.maker,token:o.tokenIn,needed:0n,count:0};
  g.needed+=o.remaining;g.count++;groups.set(key,g);
 }
 return groups;
}
export function issue(g){
 if(!g||g.balance==null||g.allowance==null)return "未核实";
 const problems=[];
 if(g.balance<g.needed)problems.push("余额");
 if(g.allowance<g.needed)problems.push("授权");
 return problems.length?problems.join("、")+"不足":"充足";
}
export function totals(orders){
 const counts=Object.fromEntries(Object.keys(labels).map(k=>[k,0]));
 const token=new Map(),pairs=new Map(),makers=new Set();
 let fills=0;
 function asset(t){
  if(!token.has(t.address))token.set(t.address,{t,sold:0n,received:0n,pending:0n,fee:0n,reward:0n,platform:0n,open:0});
  return token.get(t.address);
 }
 for(const o of orders){
  counts.all++;counts[o.status]++;makers.add(o.maker);fills+=o.fills.length;
  const a=asset(o.from),b=asset(o.to),settlement=asset(o.feeAsset??(o.feeToken===o.to.address?o.to:o.from));
  a.sold+=o.sold;b.received+=o.received;
  settlement.fee+=o.fee;settlement.reward+=o.reward;settlement.platform+=o.platform;
  const key=pairKey(o),p=pairs.get(key)??{key,name:pairName(o),from:o.from,to:o.to,total:0,open:0,pending:0n};
  p.total++;
  if(o.active){counts.open++;p.open++;p.pending+=o.pending;a.open++;a.pending+=o.pending}
  pairs.set(key,p);
 }
 return {counts,makers:makers.size,fills,tokens:[...token.values()],pairs:[...pairs.values()].sort((a,b)=>b.open-a.open||b.total-a.total)};
}

export function selectOrders(orders,{key="all",pair="",search="",risk=false,sort="recent"}={}){
 const q=search.toLowerCase().trim();
 const hits=orders.filter(o=>matches(o,key)&&(!pair||pair===pairKey(o))&&
  (!risk||o.active&&issue(o.funding)!=="充足")&&
  (!q||[o.id,o.maker,o.referrer,o.tokenIn,o.tokenOut,o.from.symbol,o.to.symbol,o.placed.hash,o.cancel?.hash,
    ...o.fills.map(f=>f.hash)].some(x=>x?.toLowerCase().includes(q))));
 if(sort==="due")hits.sort((a,b)=>a.deadline-b.deadline);
 if(sort==="first")hits.reverse();
 return hits;
}

const cell=x=>{
 let s=String(x??"");
 if(/^[\s]*[=+@-]/.test(s))s="'"+s;
 return '"'+s.replaceAll('"','""')+'"';
};
export function toCSV(orders,block){
 const rows=[["快照区块","订单 ID","下单钱包","状态","挂单时间（北京）","截止时间（北京）","卖出币","卖出合约","买入币","买入合约","委托量","已成交卖出","未售出（含已关闭）","有效待成交","最低实收","净限价","实际到账","成交次数","服务费（结算币）","平台份额","邀请份额","邀请人","同币资金覆盖","挂单交易","成交交易","撤单交易","限价类型","单价单位","成交均价","费用币种","订单合约"]];
 for(const o of orders){
  const a=x=>quantity(x,o.from),b=x=>quantity(x,o.to),feeAsset=o.feeAsset??(o.feeToken===o.to.address?o.to:o.from);
  const f=x=>quantity(x,feeAsset);
  const {side,unit}=pricePair(o.from,o.to);
  rows.push([block,o.id,o.maker,labels[o.status],fmtTime(o.placed.time),fmtTime(o.deadline),
   o.from.symbol,o.tokenIn,o.to.symbol,o.tokenOut,a(o.amountIn),a(o.sold),a(o.remaining),a(o.pending),
   b(o.minOut),netPrice(o),b(o.received),o.fills.length,f(o.fee),f(o.platform),f(o.reward),o.referrer,
   o.active?issue(o.funding):"",o.placed.hash,o.fills.map(f=>f.hash).join(" "),o.cancel?.hash,side,unit,executionPrice(o),feeAsset.symbol,o.contractAddress]);
 }
 return "\ufeff"+rows.map(row=>row.map(cell).join(",")).join("\r\n");
}
