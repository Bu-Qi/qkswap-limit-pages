// Shared by the private website and the order server. All prices use integers.
export const TYPES={Order:[['maker','address'],['epoch','uint64'],['tokenIn','address'],['tokenOut','address'],['sellAmount','uint128'],['maxDebit','uint128'],
 ['minReceive','uint128'],['minPart','uint128'],['deadline','uint48'],['salt','uint256']].map(([name,type])=>({name,type}))};
export function domain(chainId,verifyingContract) {return {name:'QKI Private Limit',version:'2',chainId,verifyingContract}}
export const ceil=(x,y)=>(x+y-1n)/y;
export const min=(x,y)=>x<y?x:y;
export function atoms(text,d) {
 const s=String(text).trim();
 if(!/^(0|[1-9][0-9]{0,39})(\.[0-9]{1,38})?$/.test(s)) throw Error('请输入十进制数字');
 const [a,b='']=s.split('.');
 if(b.length>d)throw Error('最多支持 '+d+' 位小数');
 const n=BigInt(a+b.padEnd(d,'0'));
 if(n>=2n**128n)throw Error('金额超出范围');
 return n;
}
export function fmt(n,d) {
 const v=BigInt(n).toString().padStart(d+1,'0');
 return d?(v.slice(0,-d)+'.'+v.slice(-d)).replace(/\.?0+$/,''):v;
}
export function quoteAxis(a,b){
 const buy=a.symbol==='USDT';
 return {buy,unit:buy?a.symbol+' / '+b.symbol:b.symbol+' / '+a.symbol,label:buy?'最高买价':'最低卖价'};
}
export function makeOrder({maker,epoch,input,output,quantity,extra='0',limit,minPart,deadline,salt}){
 if(input.address===output.address)throw Error('请选择不同的币种');
 const sellAmount=atoms(quantity,input.decimals),part=atoms(minPart||quantity,input.decimals);
 const maxDebit=sellAmount+atoms(extra||'0',input.decimals);
 if(input.symbol!=='LUC'&&sellAmount!==maxDebit)throw Error('这个币种不允许额外扣款');
 const price=atoms(limit,24);
 if(!price || !sellAmount || !part || part>sellAmount)throw Error('检查价格、卖出量和最小拆单量');
 const buy=quoteAxis(input,output).buy;
 const numerator=maxDebit*10n**BigInt(output.decimals)*(buy?10n**24n:price);
 const denominator=10n**BigInt(input.decimals)*(buy?price:10n**24n);
 const receive=ceil(numerator,denominator);
 if(maxDebit>=2n**128n || receive>=2n**128n)throw Error('金额超出范围');
 return {maker,epoch:String(epoch),tokenIn:input.address,tokenOut:output.address,sellAmount:String(sellAmount),maxDebit:String(maxDebit),
  minReceive:String(receive),minPart:String(part),deadline:String(deadline),salt:String(salt)};
}
export function paths(input,output,bridges){
 const mids=[...new Set(bridges)].filter(t=>t!==input&&t!==output);
 if(input===output||mids.length>2)throw Error('交易路径无效');
 return [[input,output],...mids.map(t=>[input,t,output]),...mids.flatMap(a=>mids.filter(b=>a!==b).map(b=>[input,a,b,output]))];
}
export function effectivePrice(a,b,debit,received){
 const buy=quoteAxis(a,b).buy;
 const x=BigInt(received)*10n**BigInt(a.decimals),y=BigInt(debit)*10n**BigInt(b.decimals);
 return fmt((buy?y:x)*10n**14n/(buy?x:y),14);
}
export const stringify=data=>JSON.stringify(data,(_,v)=>typeof v==='bigint'?String(v):v);
