import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {compilerInput, compiledContract} from "../compile.mjs";
import solc from "solc";
import {getAddress, keccak256, zeroPadValue} from "ethers";

export function quoteRelease(){
 const manifest=JSON.parse(readFileSync(new URL("../deployments/qki-quote-fees.json",import.meta.url)));
 const path="contracts/QKSwapQuoteFeeOrders.sol", name="QKSwapQuoteFeeOrders";
 const input=compilerInput({[path]:readFileSync(new URL("../"+path,import.meta.url),"utf8")});
 input.settings.outputSelection["*"][""]=["ast"];
 const output=JSON.parse(solc.compile(JSON.stringify(input)));
 const {abi,immutableReferences,deployedBytecode,bytecode}=compiledContract(output.contracts,path,name);
 const nodes=output.sources[path].ast.nodes.find(n=>n.name===name).nodes;
 const places=new Map(nodes.filter(n=>n.mutability==="immutable").map(n=>[String(n.id),n.name]));
 const seen=new Set();
 const runtime=deployedBytecode.slice(2).split("");
 for(const [id,refs] of Object.entries(immutableReferences)){
  const key=places.get(id);
  const { [key]:value }=manifest;
  if(!value||!refs.length)throw Error("Unpinned immutable "+key);
  seen.add(key);
  for(const {start,length} of refs)runtime.splice(start*2,length*2,...zeroPadValue(getAddress(value),length).slice(2));
 }
 if(seen.size!==6||places.size!==6)throw Error("Quote-fee manifest incomplete");
 const deployedCode="0x"+runtime.join("");
 if(createHash("sha256").update(deployedCode).digest("hex")!==manifest.explorerRuntimeHexSha256)throw Error("Explorer runtime fingerprint mismatch");
 return {config:{...manifest,contractAddress:getAddress(manifest.contractAddress),runtimeHash:keccak256(deployedCode)},abi};
}
