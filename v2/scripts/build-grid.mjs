import {createRequire} from "node:module";
import {writeFileSync,readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {resolve} from "node:path";
const root=fileURLToPath(new URL("../",import.meta.url));
const {build}=createRequire(resolve(root,"web/package.json"))("esbuild");
const read=name=>readFileSync(resolve(root,"grid",name),"utf8");
const {outputFiles,metafile}=await build({entryPoints:[resolve(root,"grid/ui.js")],bundle:true,minify:true,
  loader:{".png":"dataurl",".jpg":"dataurl"},write:false,format:"iife",target:"es2022",legalComments:"inline",metafile:true});
const code=outputFiles[0].text.replace(/<\/script/gi,"<\\/script");
const html=read("page.html").replace("<!-- CSS -->",()=>"<style>"+read("style.css")+"</style>")
 .replace("<!-- JS -->",()=>"<script>"+code+"</script>");
if(/eth_send|eth_requestAccounts|window\.ethereum|eth_sign|personal_sign|wallet_switchEthereumChain|sendRawTransaction/.test(html)||
 Object.keys(metafile.inputs).some(x=>/web\/src\/(app|live|wallet)\.js/.test(x)))throw Error("Unexpected wallet operation in simulator");
writeFileSync(resolve(root,"grid/index.html"),html);
console.log("Built read-only QKSwap grid simulator",Buffer.byteLength(html),"bytes");
