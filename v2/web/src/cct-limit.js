import {TOKENS,ZERO,ceil,unitPrice} from "./domain.js";
const cct=TOKENS.CCT.address.toLowerCase();
const isCct=t=>t?.address?.toLowerCase()===cct;

// Invert net = base - floor((base + residue)/100), including the order's
// fee carry. No decimal approximation or rounding down the maker's minimum.
export function quoteBaseForNet(net,carry=0n,referred=false){
 if(net<=0n||carry<0n||carry>=500n)return null;
 const least=net+(net-1n+carry%100n)/99n;
 const min=referred?500n:100n;
 return least>min?least:min;
}

// Reference only. Keep the input reserve fixed, solve for the least output
// reserve, then display the *pre-swap reserve ratio*, in the price field's units.
// This is never passed to a contract or used to mark a fill as executable.
export function cctLimitPool(o,m,l){
 const sells=isCct(o.from),buys=isCct(o.to);
 if((!sells&&!buys)||!l.required||l.part<=0n||m.rin<=0n||m.rout<=0n||l.valid===false)return null;
 const {input,output}=l;
 if(input?.extra||output?.extra||input?.unknown||output?.unknown)return null;
 const missingIn=sells&&input?.cost==null;
 const missingOut=buys&&output?.bps==null;
 if(!missingIn&&input?.cost==null)return null;
 // In a disconnected CCT sale we know the pool fee and service fee but
 // not the maker's tax. Do not apply this fallback to an unknown other leg.
 if(missingIn&&![TOKENS.WQKI.address,TOKENS.USDT.address].includes(o.to.address))return null;
 if(!missingOut&&output?.bps==null&&!missingIn)return null;
 const credit=l.net-(input?.cost??0n),rin=m.rin+(input?.addIn??0n);
 const rate=output?.bps??0n;
 if(credit<=0n||rin<=0n||rate<0n||rate>=10000n)return null;
 const net=l.outputFee?quoteBaseForNet(l.required,o.feeCarry??0n,!!o.referrer&&o.referrer!==ZERO):l.required;
 if(!net)return null;
 const gross=(net-1n)*10000n/(10000n-rate)+1n;
 const dx=credit*997n;
 const target=ceil(gross*(rin*1000n+dx),dx)+(input?.takeOut??0n);
 if(target<=0n||target>=(1n<<112n))return null;
 const price=unitPrice(m.rin,target,o.from,o.to,true);
 if(!price||price==="0")return null;
 return {price,target,partialTax:missingIn||missingOut,
  variable:!!(input?.dynamic||output?.dynamic||input?.settling||output?.settling||input?.linked||output?.linked)};
}
