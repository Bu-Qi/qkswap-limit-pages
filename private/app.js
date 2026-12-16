import {makeOrder,fmt,quoteAxis} from './terms.mjs';
import {M,T} from './abi.js';
const $=id=>document.getElementById(id), chain=20181205n, expected='0x'+chain.toString(16);
const answer=await fetch('./deployment.json',{cache:'no-store'});
if(!answer.ok)throw Error('缺少已核验部署清单');
const d=await answer.json(), wallet=window.ethereum;
let user='',allowed=false,busy=false,accessRevision=0,accessBusy=false;
let view='open',orderOwner='',orderRows=[],fillOwner='';
const FILLED='0x2030e7b92650c9b8db30b0635404f5cdc8e2ef20bedc4d667e52cae22bbb4611';
const tokens=d.tokens;
const MAX_APPROVAL=(1n<<256n)-1n, LARGE_APPROVAL=(1n<<128n)-1n;
const w=x=>typeof x==='string'&&/^0x[0-9a-f]{40}$/i.test(x)?x.slice(2).toLowerCase().padStart(64,'0'):BigInt(x).toString(16).padStart(64,'0');
const words=x=>x.slice(2).match(/.{64}/g)||[];
const int=w=>BigInt('0x'+w), addr=x=>'0x'+x.slice(-40).toLowerCase();
const ord=o=>M.fields.map(k=>w(o[k])).join('');
const message=t=>{$('status').textContent=t};
function active(){if(!wallet||!user)throw Error('请先连接 QKI 钱包');}
const req=(method,params=[])=>wallet.request({method,params});
const call=(to,data,tag='latest')=>req('eth_call',[{to,data},tag]);
const connectLink=$('explorer');
if(/^0x[\da-f]{40}$/i.test(d.address)){connectLink.href='https://scan.qki.dev/address/'+d.address;connectLink.hidden=false}
async function verify(tag='latest'){
 active();
 if(BigInt(await req('eth_chainId'))!==chain)throw Error('请在钱包切换到 QKI 主网（20181205）');
 if((await req('eth_accounts'))[0]?.toLowerCase()!==user.toLowerCase())throw Error('钱包已切换，请重新连接');
 const code=await req('eth_getCode',[d.address,tag]);
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(code.toLowerCase()))),i=>i.toString(16).padStart(2,'0')).join('');
 if(hash!==d.runtimeSha256)throw Error('链上合约与部署清单不一致');
 return BigInt(await call(d.address,M.epoch+w(user),tag));
}
const sym=()=>tokens.find(t=>t.symbol===$('asset').value);
function pair(){
 const token=sym(), usd=tokens.find(t=>t.symbol==='USDT');
 return $('side').value==='buy'?[usd,token]:[token,usd];
}
function draft(){
 const [input,output]=pair();
 return {input,output,quantity:$('amount').value,extra:input.symbol==='LUC'?$('extra').value:'0',
  limit:$('limit').value,minPart:$('part').value,hours:Number($('hours').value)};
}
function preview(){
 const q=draft(),[a,b]=[q.input,q.output];
 $('previewPair').textContent=a.symbol+' → '+b.symbol;
 $('approvalHint').textContent='最大授权只给当前卖出币 '+a.symbol+'，同币种后续挂单可复用。';
 $('previewNumbers').hidden=true;
 if(!q.quantity.trim()||!q.limit.trim()){
  $('review').textContent='填写数量和限价后显示。这里不是实时行情。';
  return;
 }
 try{
  const o=makeOrder({...q,maker:d.admin,epoch:1,deadline:1,salt:1});
  $('previewDebit').textContent=fmt(o.maxDebit,a.decimals)+' '+a.symbol;
  $('previewNet').textContent=fmt(o.minReceive,b.decimals)+' '+b.symbol;
  $('review').textContent=BigInt(o.maxDebit)>BigInt(o.sellAmount)?
   '* 按整单最大扣款折算；实扣较少时，最低净收按相同限价比例计算。不是实际成交报价。':
   '* 按整单限价计算。实际成交量、到账和 Gas 以链上结果为准。';
  $('previewNumbers').hidden=false;
 }catch(e){$('review').textContent=e.message;}
}
function shape(){
 const [a,b]=pair(),s=quoteAxis(a,b);
 $('sellSide').setAttribute('aria-pressed',String(!s.buy));
 $('buySide').setAttribute('aria-pressed',String(s.buy));
 $('priceLabel').textContent=s.label+'（'+s.unit+'）';
 $('amountLabel').textContent='名义卖出量（'+a.symbol+'）';
 $('partLabel').textContent='最小拆单（'+a.symbol+'）';
 $('extraBox').hidden=a.symbol!=='LUC';
 $('extraBox').style.display=a.symbol==='LUC'?'grid':'none';
 preview();
}
async function form(epoch,q,owner){
 if(epoch%2n!==1n||owner!==user)throw Error('钱包或交易权限已变化。');
 const b=await req('eth_getBlockByNumber',['latest',false]),hours=q.hours;
 if(!Number.isInteger(hours)||hours<1||hours>720)throw Error('有效期请输入 1 至 720 小时');
 const now=Number(BigInt(b.timestamp));
 if(Math.abs(Date.now()/1000-now)>120)throw Error('节点区块过旧，暂停签单');
 const salt=BigInt('0x'+Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join(''))||1n;
 return makeOrder({...q,maker:owner,epoch,deadline:now+hours*3600,salt});
}
async function send(to,data,label){
 const hash=await req('eth_sendTransaction',[{from:user,to,data,value:'0x0'}]);
 message(label+'已提交，等待链上确认：\n'+hash+'\n如未确认，请先在钱包查回执，不要重复发送。');
 for(let i=0;i<22;i++){
  const receipt=await req('eth_getTransactionReceipt',[hash]);
  if(receipt){if(Number(receipt.status)!==1)throw Error(label+'链上失败：'+hash); message(label+'已确认：\n'+hash);return true;}
  await new Promise(r=>setTimeout(r,2500));
 }
 return false;
}
function act(fn){return async ev=>{
 ev?.preventDefault();if(busy)return;busy=true;render();
 try{await fn()}catch(e){message(e?.code===4001?'已取消钱包确认。':String(e?.message??e).slice(0,310))}
 finally{busy=false;render()}
};}
function render(){
 for(const name of ['approve','place'])$(name).disabled=busy||!allowed;
 $('refresh').disabled=busy||!user;
 for(const n of ['add','remove'])$(n).disabled=busy;
}
async function refresh(){
 await verify();
 const rows=$('orders'),pending=[],nextOrders=[],lookupOwner=user;
 const n=Number(await req('eth_blockNumber')), maker='0x'+w(user);
 for(let from=d.block;from<=n;from+=500){
  const logs=await req('eth_getLogs',[{address:d.address,fromBlock:'0x'+from.toString(16),toBlock:'0x'+Math.min(from+499,n).toString(16),topics:[T.placed,null,maker]}]);
  pending.push(...logs.filter(l=>!l.removed));
 }
 rows.replaceChildren();
 for(const l of pending.reverse()){
  const v=words(l.data);
  if(v.length!==M.fields.length)throw Error('订单数据异常');
  const signed=M.fields.map((k,i)=>k==='maker'||k==='tokenIn'||k==='tokenOut'?addr(v[i]):String(int(v[i])));
  const o=Object.fromEntries(M.fields.map((f,i)=>[f,signed[i]])), id=l.topics[1];
  const [s,c,g]=await Promise.all([call(d.address,M.sold+wHash(id)),call(d.address,M.cancelled+wHash(id)),call(d.address,M.epoch+w(user))]);
  const a=tokens.find(t=>t.address.toLowerCase()===o.tokenIn),b=tokens.find(t=>t.address.toLowerCase()===o.tokenOut);
  const left=BigInt(o.sellAmount)-BigInt(s),state=BigInt(c)?'已撤单':!left?'已成交':BigInt(g)!==BigInt(o.epoch)?'名单失效':Number(o.deadline)<Date.now()/1000?'已到期':'待成交';
  if(lookupOwner!==user)throw Error('钱包已切换，请重新刷新订单。');
  nextOrders.push({id,a,b});
  const row=document.createElement('li');row.dataset.orderState=state==='待成交'?'open':'history';row.textContent=a.symbol+' → '+b.symbol+' · 剩余 '+fmt(left,a.decimals)+' '+a.symbol+' · '+state+' ';
  if(state==='待成交'){
   const btn=document.createElement('button');btn.textContent='撤单';
   btn.onclick=act(async()=>{await verify();if(await send(d.address,M.cancel+ord(o),'撤单'))await refresh()});row.append(btn);
  }
  rows.append(row);
 }
 if(lookupOwner!==user)throw Error('钱包已切换，请重新刷新订单。');
 orderOwner=lookupOwner;orderRows=nextOrders;fillOwner='';$('fillRows').replaceChildren();showOrders();
 if(view==='fills')await loadFills();
}
function showOrders(){
 const ready=!!user&&orderOwner===user,fills=view==='fills',notice=$('ordersNotice');
 $('orders').hidden=fills;$('fillRows').hidden=!fills;
 for(const btn of document.querySelectorAll('[data-order-view]'))btn.setAttribute('aria-pressed',String(btn.dataset.orderView===view));
 let found=0;
 for(const li of $('orders').children){li.hidden=li.dataset.orderState!==view;if(!li.hidden)found++;}
 if(!user){notice.textContent='连接钱包后查看委托。';return;}
 if(!ready){notice.textContent='点击「刷新订单」读取当前钱包记录。';return;}
 if(fills){notice.textContent=fillOwner===user?($('fillRows').children.length?'以下均为已上链的成交。':'尚无链上成交。'):'读取成交明细中…';return;}
 notice.textContent=found?'':view==='open'?'没有当前挂单。':'没有历史订单。';
}
function clearOrderPanels(){
 orderOwner='';orderRows=[];fillOwner='';$('orders').replaceChildren();$('fillRows').replaceChildren();showOrders();
}
async function loadFills(){
 const owner=user;
 if(!owner||orderOwner!==owner||fillOwner===owner)return;
 if(!orderRows.length){fillOwner=owner;showOrders();return;}
 await verify();
 const keys=new Map(orderRows.map(o=>[o.id,o])), n=Number(await req('eth_blockNumber')), hits=[];
 showOrders();
 try{
  for(let from=d.block;from<=n;from+=500){
   const values=[...keys.keys()];
   for(let i=0;i<values.length;i+=30){
    if(owner!==user)return;
    hits.push(...await req('eth_getLogs',[{address:d.address,fromBlock:'0x'+from.toString(16),toBlock:'0x'+Math.min(from+499,n).toString(16),topics:[FILLED,values.slice(i,i+30)]}]));
   }
  }
 }catch(e){$('ordersNotice').textContent='无法从钱包节点读取成交明细，请重试。';throw e;}
 if(owner!==user||orderOwner!==owner)return;
 const frag=document.createDocumentFragment(),seen=new Set();
 hits.sort((a,b)=>Number(b.blockNumber)-Number(a.blockNumber)||Number(b.logIndex)-Number(a.logIndex));
 for(const l of hits){
  const k=l.transactionHash+':'+l.logIndex,o=keys.get(l.topics?.[1]),v=words(l.data);
  if(l.removed||seen.has(k)||!o||v.length!==5||l.address?.toLowerCase()!==d.address.toLowerCase()||l.topics[0]!==FILLED||!/^0x[0-9a-f]{64}$/i.test(l.transactionHash??''))continue;
  seen.add(k);
  const row=document.createElement('li'),link=document.createElement('a');
  row.textContent='扣款 '+fmt(int(v[2]),o.a.decimals)+' '+o.a.symbol+' · 净到账 '+fmt(int(v[3]),o.b.decimals)+' '+o.b.symbol+' · ';
  link.href='https://scan.qki.dev/tx/'+l.transactionHash;link.textContent='查看成交';row.append(link);frag.append(row);
 }
 $('fillRows').replaceChildren(frag);fillOwner=owner;showOrders();
}
function wHash(x){if(!/^0x[\da-f]{64}$/i.test(x))throw Error('订单编号异常');return x.slice(2);}
function accessText(copy){$('accessState').textContent=copy;}
async function checkAccess({recover=false,manual=false}={}){
 if(!wallet||accessBusy||(!recover&&!user))return;
 const revision=accessRevision;
 accessBusy=true;$('accessCheck').disabled=true;
 if(manual)accessText('正在核对钱包和名单…');
 let deadline;
 try{
  const result=await Promise.race([(async()=>{
   const [accounts,network]=await Promise.all([req('eth_accounts'),req('eth_chainId')]);
   const selected=accounts[0];
   if(revision!==accessRevision)return;
   if(!selected)return {selected:''};
   if(selected.toLowerCase()!==user.toLowerCase()){
    user=selected;allowed=false;clearOrderPanels();
   }
   if(BigInt(network)!==chain)return {selected,issue:'当前不是 QKI 主网，无法核对名单。'};
   const b=await req('eth_getBlockByNumber',['latest',false]);
   if(!/^0x[0-9a-f]+$/i.test(b?.number??'')||!/^0x[0-9a-f]+$/i.test(b?.timestamp??'')||
      Math.abs(Date.now()/1000-Number(BigInt(b.timestamp)))>120)
     return {selected,issue:'钱包节点区块偏旧或不可用，暂未确认名单。'};
   if(revision!==accessRevision)return;
   const epoch=await verify(b.number);
   return {selected,epoch,block:BigInt(b.number)};
  })(),new Promise((_,reject)=>{deadline=setTimeout(()=>reject(Error('名单读取超时')),7000);})]);
  if(revision!==accessRevision||!result)return;
  const {selected,issue,epoch,block}=result;
  const permit=!issue&&typeof epoch==='bigint'&&epoch%2n===1n;
  user=selected;allowed=permit;
  $('admin').hidden=!selected||!!issue||selected.toLowerCase()!==d.admin.toLowerCase();
  if(!selected){accessText('尚未连接钱包。');return;}
  const short=selected.slice(0,8)+'…'+selected.slice(-4);
  accessText(short+' · '+(issue??((allowed?'在交易名单内':'当前钱包节点未查到名单权限')+' · 区块 '+block.toLocaleString('en-US'))));
  $('accessState').title=selected;
 }catch(e){
  if(revision===accessRevision){accessRevision++;allowed=false;$('admin').hidden=true;accessText('暂未确认名单：'+String(e?.message??e).slice(0,140));}
 }finally{clearTimeout(deadline);accessBusy=false;$('accessCheck').disabled=false;render();}
}
$('connect').onclick=act(async()=>{
 if(!wallet)throw Error('请用带 QKI 钱包的浏览器打开。');
 user=(await req('eth_requestAccounts'))[0]||''; allowed=false;accessRevision++;
 if(BigInt(await req('eth_chainId'))!==chain)await req('wallet_switchEthereumChain',[{chainId:expected}]);
 await checkAccess({recover:true,manual:true});
 if(user)message('已连接钱包：'+user);
});
$('accessCheck').onclick=()=>{void checkAccess({recover:true,manual:true});};
async function canApprove(owner,token,amount){
 try{
  const out=await req('eth_call',[{from:owner,to:token,data:M.approve+w(d.address)+w(amount)},'latest']);
  if(out==='0x'||(/^0x[0-9a-f]{64}$/i.test(out)&&BigInt(out)===1n))return true;
  if(/^0x[0-9a-f]{64}$/i.test(out)&&BigInt(out)===0n)return false;
  throw Error('代币授权预检返回异常，未发送授权。');
 }catch(e){
  if(/revert|non-zero to non-zero/i.test(String(e?.message??'')+' '+String(e?.data?.message??'')))return false;
  throw e;
 }
}
$('approve').onclick=act(async()=>{
 const owner=user,[token]=pair(),epoch=await verify();
 if(epoch%2n!==1n||owner!==user)throw Error('钱包或交易权限已变化。');
 const allowance=async()=>BigInt(await call(token.address,M.allowance+w(owner)+w(d.address)));
 const guard=async()=>{if((await verify())%2n!==1n||owner!==user)throw Error('钱包或交易权限已变化，已停止。');};
 const existing=await allowance();
 if(existing>=LARGE_APPROVAL){message(token.symbol+' 已有足够的长期授权，不必重复授权。');return;}
 if(!confirm('给私人限价合约最大额度授权：'+token.symbol+'。\n合约：'+d.address+'\n此后可复用这份授权，直到你撤销。授权不会替你挂单。继续？'))return;
 if(!await canApprove(owner,token.address,MAX_APPROVAL)){
  if(existing===0n||!await canApprove(owner,token.address,0n))throw Error('代币不接受本次最大授权，未发交易。');
  if(!confirm(token.symbol+' 无法直接提高原授权。要先清零旧额度，再确认一次最大授权吗？'))return;
  await guard();
  if(await allowance()!==existing)throw Error('原授权已变化，请重新检查。');
  if(!await send(token.address,M.approve+w(d.address)+w(0),'清零旧授权'))return;
  await guard();
  if(await allowance()!==0n||!await canApprove(owner,token.address,MAX_APPROVAL))throw Error('清零后无法验证最大授权，请先检查钱包。');
 }
 await guard();
 if(await send(token.address,M.approve+w(d.address)+w(MAX_APPROVAL),token.symbol+' 最大授权')){
  await guard();const actual=await allowance();
  message(actual===MAX_APPROVAL?token.symbol+' 最大授权已生效，后续可复用。':token.symbol+' 已授权，但钱包没有设置到最大额度。请在钱包核对实际额度。');
 }
});
$('order').onsubmit=act(async()=>{
 const q=draft(),owner=user,[a,b]=[q.input,q.output];
 const o=await form(await verify(),q,owner);
 const [balance,limit]=await Promise.all([call(o.tokenIn,M.balanceOf+w(user)),call(o.tokenIn,M.allowance+w(user)+w(d.address))]);
 if(BigInt(balance)<BigInt(o.maxDebit)||BigInt(limit)<BigInt(o.sellAmount))throw Error('钱包余额或当前合约授权不足。');
 if(!confirm('卖出：最多扣 '+fmt(o.maxDebit,a.decimals)+' '+a.symbol+'\n整单最低净收（按最大扣款）：'+fmt(o.minReceive,b.decimals)+' '+b.symbol+'\n订单金额、地址和价格会在链上公开。继续？'))return;
 if(BigInt(o.epoch)!==await verify()||owner!==user)throw Error('钱包或交易权限已变化，已停止。');
 if(await send(d.address,M.place+ord(o),'挂单'))await refresh();
});
$('refresh').onclick=act(refresh);
for(const btn of document.querySelectorAll('[data-order-view]'))btn.onclick=act(async()=>{view=btn.dataset.orderView;showOrders();if(view==='fills')await loadFills();});
for(const [id,enabled] of [['add',true],['remove',false]])$(id).onclick=act(async()=>{
 await verify();if(user.toLowerCase()!==d.admin.toLowerCase())throw Error('仅管理员操作');
 const a=$('members').value.trim().split(/[\s,，;；]+/).filter(Boolean).map(x=>x.toLowerCase());
 if(!a.length||a.length>32||new Set(a).size!==a.length||a.some(x=>!/^0x[\da-f]{40}$/.test(x)||BigInt(x)===0n||x===d.executor.toLowerCase()))throw Error('检查地址，单批最多 32 个，不允许重复、零地址或执行钱包');
 if(!confirm((enabled?'加入：':'移除：')+'\n'+a.join('\n')))return;
 if(await send(d.address,M.setMembers+w(64)+w(enabled?1:0)+w(a.length)+a.map(w).join(''),enabled?'加入名单':'移除名单'))await checkAccess({recover:true});
});
for(const id of ['asset','side'])$(id).onchange=shape;
for(const [id,value] of [['sellSide','sell'],['buySide','buy']])$(id).onclick=()=>{ $('side').value=value;shape(); };
$('order').addEventListener('input',preview);
for(const event of ['accountsChanged','chainChanged'])wallet?.on?.(event,()=>{accessRevision++;user='';allowed=false;$('admin').hidden=true;clearOrderPanels();accessText('账户或网络已变化，正在核对…');render();setTimeout(()=>void checkAccess({recover:true}),150);});
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!busy)void checkAccess({recover:true});});
window.addEventListener('focus',()=>{if(!busy)void checkAccess({recover:true});});
if(wallet)setInterval(()=>{if(!document.hidden&&!busy&&user)void checkAccess();},20000);
else $('accessCheck').disabled=true;
shape();render();showOrders();
