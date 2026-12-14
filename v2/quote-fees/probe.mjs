// Optional, read-only QKI test. No private keys, signer or transaction RPC.
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { Interface, keccak256, toQuantity } from "ethers";
import { compile } from "../compile.mjs";

const source = "quote-fees/ReadOnlyRoundTrip.sol";
const book = "contracts/QKSwapQuoteFeeOrders.sol";
const sources = Object.fromEntries([source, book].map(p => [p, readFileSync(p, "utf8")]));
const {abi, evm} = compile(sources)[source].ReadOnlyRoundTrip;
const iface = new Interface(abi);
const code = "0x" + evm.deployedBytecode.object;
const dummy = "0x0000000000000000000000000000000038c0fee1";
const url = process.env.QKI_READ_RPC || "https://rpc2.qkiscan.io";
const dep = JSON.parse(readFileSync("deployments/qki.json","utf8"));
const allowed = new Set(["eth_chainId", "eth_getBlockByNumber", "eth_getCode", "eth_call"]);
function batch(tasks) {
  const list = tasks.map(([method,...params],i)=>{
    if (!allowed.has(method)) throw Error("read methods only");
    return {id:i+1, jsonrpc:"2.0", method, params};
  });
  const data = JSON.parse(execFileSync("curl",["--max-time","40","-fsS","-X","POST",
    "-H","Content-Type: application/json","--data-binary","@-","--url",url],
    {input:JSON.stringify(list), maxBuffer:3_000_000, encoding:"utf8"}));
  return list.map(q=>{
    const r = data.find(x=>x.id === q.id);
    if (!r || r.error) throw Error(q.method+" #"+q.id+" "+JSON.stringify(r?.error));
    return r.result;
  });
}
const [id,block] = batch([["eth_chainId"],["eth_getBlockByNumber", process.env.QKI_PARENT || "latest",false]]);
if (BigInt(id)!==20181205n || !block?.hash) throw Error("wrong chain or missing block");
const height = block.number;
const [before, old, ...runs] = batch([
  ["eth_getCode",dummy,height], ["eth_getCode",dep.contractAddress,height],
  ...[true,false].map(useUSDT=>["eth_call",{to:dummy,gas:toQuantity(6_000_000),
    data:iface.encodeFunctionData("probe",[useUSDT])},height,
    {[dummy]:{code, balance:toQuantity(4n*10n**18n)}}])
]);
if (before!=="0x" || keccak256(old)!==dep.runtimeHash) throw Error("occupied test account or unexpected V2 runtime");
const [again] = batch([["eth_getBlockByNumber",height,false]]);
if (again?.hash!==block.hash) throw Error("block changed");
const results = runs.map((raw,i)=>{
  const [r] = iface.decodeFunctionResult("probe",raw);
  return {token:i===0?"USDT":"WQKI", quoteDecimals:i===0?6:18, ...r.toObject()};
});
console.log(JSON.stringify({
  mode:"eth_call with ephemeral code and simulated balance. No blockchain writes. Amounts in atoms, CCT decimals 8. Gas measurements are nested calls with warm state, not transaction estimates.",
  height:Number(height),hash:block.hash,at:new Date(Number(block.timestamp)*1000).toISOString(),
  previousContract:dep.contractAddress, previousRuntimeVerified:true,results
},(_,v)=>typeof v==="bigint"?String(v):v,2));
