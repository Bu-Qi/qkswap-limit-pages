import {rpcNodes} from "../web/src/read-node.js";
import {quoteRelease} from "./pin-quote-fees.mjs";
import {unifiedRelease,unifiedTemplate} from "./pin-unified.mjs";
import {createRequire} from "node:module";
import {mkdirSync,writeFileSync,readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {resolve,dirname} from "node:path";
import {FACTORY,TREASURY,CHAIN_ID,runtimeHash,artifact,checkDeployment,checkNetwork,getProvider,readJson} from "../lib/protocol.mjs";
import {getAddress} from "ethers";
const base=fileURLToPath(new URL("../web/",import.meta.url));
const {build}=createRequire(resolve(base,"package.json"))("esbuild");
const [mode,path]=process.argv.slice(2);
if(mode && !["--live","--verified","--test-build"].includes(mode))throw Error("Expected --live CONFIG or no arguments");
const demo=!mode;
let config;
if(mode==="--verified"){
 const m=readJson(new URL("../deployments/qki.json", import.meta.url));
 if(m.chainId!==Number(CHAIN_ID)||m.factory!==FACTORY||m.treasury!==TREASURY ||
    m.runtimeHash!==runtimeHash(FACTORY,m.executor,TREASURY)||m.deploymentBlock<1)throw Error("Recompile and compare contract manifest");
 config={contractAddress:getAddress(m.contractAddress),executor:getAddress(m.executor),deploymentBlock:m.deploymentBlock,runtimeHash:m.runtimeHash};
}else if(mode==="--live"){
 const c=readJson(path);
 if(c.broadcast!==true || !c.fillCapQki || !c.dailyCapQki)throw Error("Live executor and gas caps must already be configured");
 const manifest=readJson(resolve(c.stateDir,"deployment.json"));
 const provider=getProvider(c.rpcUrl);
 try{
  await checkNetwork(provider);
  await checkDeployment(provider,manifest.contractAddress,c.executorAddress);
  const r=await provider.getTransactionReceipt(manifest.transactionHash);
  if(!r || r.status!==1 || r.blockNumber!==manifest.deploymentBlock || r.contractAddress!==manifest.contractAddress)throw Error("Bad deployment receipt");
  config={contractAddress:getAddress(manifest.contractAddress),executor:getAddress(c.executorAddress),deploymentBlock:r.blockNumber,runtimeHash:runtimeHash(FACTORY,c.executorAddress,TREASURY)};
 } finally {provider.destroy()}
}else if(!demo){
 // Compile verification only. Never emit or serve a transaction-enabled test build.
 config={contractAddress:"0x0000000000000000000000000000000000000000",executor:null,deploymentBlock:0,runtimeHash:"0x"};
}
const quote=demo?null:quoteRelease();
const unified=demo?null:mode==="--test-build"?{abi:(await unifiedTemplate()).abi,config:{}}:await unifiedRelease();
if(!demo&&mode!=="--test-build"){
 if(!quote||unified.config.executor!==config.executor||new Set([config.contractAddress,quote.config.contractAddress,unified.config.contractAddress]).size!==3)
  throw Error("Expected three different books with a common executor");
}
if(quote&&(quote.config.chainId!==Number(CHAIN_ID)||quote.config.executor!==config.executor&&mode!=="--test-build"||
   quote.config.factory!==FACTORY||quote.config.treasury!==TREASURY))throw Error("Quote-fee deployment does not match release");
const {outputFiles}=await build({entryPoints:[resolve(base,"src/app.js")],bundle:true,loader:{".png":"dataurl",".jpg":"dataurl"},minify:true,write:false,format:"iife",target:"es2022",legalComments:"inline",
 plugins:[{name:"mode",setup(b){
  b.onResolve({filter:/^build:desk$/},()=>({path:resolve(base,demo?"src/demo.js":"src/live.js")}));
  b.onResolve({filter:/^build:deployment$/},()=>({path:"config",namespace:"pinned"}));
  b.onLoad({filter:/.*/,namespace:"pinned"},()=>({contents:"export const config="+JSON.stringify(config)+";export const abi="+JSON.stringify(artifact.abi)+";export const quoteRelease="+JSON.stringify(quote&&{config:quote.config,abi:quote.abi})+";export const unifiedRelease="+JSON.stringify(unified)+";"}));
 }}]});
const code=outputFiles[0].text.replace(/<\/script/gi,"<\\/script");
if(mode==="--test-build"){
 if(!code.includes("eth_sendTransaction"))throw Error("Missing wallet code");
 console.log("Wallet adapter compiled in memory only");
 process.exit(0);
}
const logo="data:image/svg+xml;base64,"+readFileSync(resolve(base,"src/mark.svg")).toString("base64");
const branded=file=>readFileSync(resolve(base,"src",file),"utf8")
 .replace("<!-- ICON -->",'<link rel="icon" type="image/svg+xml" href="'+logo+'">')
 .replace("<!-- BRAND -->",'<img width="40" height="40" alt="" src="'+logo+'"><span>QK<span>Swap</span></span>');
const brandStyles=readFileSync(resolve(base,"src/brand.css"),"utf8");
let html=branded("index.html");
if(!demo){
 html=html.replace("<!-- STATS NAV -->",'<a href="./stats/">挂单统计</a>')
  .replace("<!-- STATS MOBILE -->",'<a href="./stats/" class="statsLink"><svg><use href="#chartMark"/></svg>挂单统计</a>');
}
const nodeStyles=demo?"":readFileSync(resolve(base,"src/node-controls.css"),"utf8");
const css=readFileSync(resolve(base,"src/styles.css"),"utf8")+nodeStyles+brandStyles+readFileSync(resolve(base,"src/trading.css"),"utf8");
if(demo){
 if(/eth_sendTransaction|eth_requestAccounts|window\.ethereum|eth_sign|personal_sign/.test(code))throw Error("Unsafe preview");
 html=html.replace("<title>QKSwap","<title>模拟预览 · QKSwap").replace("<head>",'<head><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src data:; connect-src \'none\'; base-uri \'none\'; form-action \'none\'">');
}
const dir=resolve(base,demo?"docs":"release");
mkdirSync(dir,{recursive:true});
writeFileSync(resolve(dir,"index.html"),html.replace("<!-- STYLES -->",()=>"<style>"+css+"</style>").replace("<!-- SCRIPT -->",()=>"<script>"+code+"</script>"));
console.log(demo?"Offline simulation":"Live wallet build",dir);


// Independently bundled public dashboard. Only event decoding, state and
// read-only fill simulation are included, with no wallet connection.
if(!demo){
 const manifest={...config,chainId:Number(CHAIN_ID)};
 const readAbi=abi=>abi.filter(i=>i.type==="event"&&["OrderPlaced","OrderFilled","OrderCancelled"].includes(i.name)||i.type==="error"||["state","fillOrder"].includes(i.name));
 const books=[{id:"legacy",label:"旧版限价",manifest,abi:readAbi(artifact.abi)}];
 if(quote)books.unshift({id:"cct",label:"CCT 旧单",manifest:{...quote.config,quoteFee:true},abi:readAbi(quote.abi)});
 books.unshift({id:"unified",label:"通用限价",manifest:{...unified.config,quoteFee:true,unified:true},abi:readAbi(unified.abi)});
 const result=await build({entryPoints:[resolve(base,"src/stats.js")],bundle:true,minify:true,write:false,format:"iife",target:"es2022",
  loader:{".png":"dataurl",".jpg":"dataurl"},legalComments:"inline",plugins:[{name:"stats",setup(b){
   b.onResolve({filter:/^build:stats$/},()=>({path:"stats",namespace:"public"}));
   b.onLoad({filter:/.*/,namespace:"public"},()=>({contents:"export const books="+JSON.stringify(books)+";"}));
  }}]});
 const js=result.outputFiles[0].text.replace(/<\/script/gi,"<\\/script");
 if(/eth_send|eth_requestAccounts|window\.ethereum|eth_sign|personal_sign|wallet_switchEthereumChain/.test(js))throw Error("Unexpected wallet code in stats");
 // Restrict dashboard reads to the exact HTTPS origins of the visible presets.
 const origins=rpcNodes.map(n=>{
  const u=new URL(n.url);
  if(u.protocol!=="https:"||u.origin!==n.url)throw Error("Unexpected RPC origin");
  return u.origin;
 });
 const source=branded("stats.html")
  .replace("connect-src 'none';","connect-src "+origins.join(" ")+";");
 const style=readFileSync(resolve(base,"src/stats.css"),"utf8")+nodeStyles+brandStyles;
 mkdirSync(resolve(dir,"stats"),{recursive:true});
 writeFileSync(resolve(dir,"stats/index.html"),source.replace("<!-- STYLES -->",()=>"<style>"+style+"</style>").replace("<!-- SCRIPT -->",()=>"<script>"+js+"</script>"));
 console.log("Public order dashboard",resolve(dir,"stats"));
}
