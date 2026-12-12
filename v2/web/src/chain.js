import {abi,config} from "build:deployment";
const {contractAddress:CONTRACT,deploymentBlock:DEPLOYMENT_BLOCK,runtimeHash:RUNTIME_HASH}=config;
import { Interface, keccak256, toQuantity, zeroPadValue } from "ethers";
import { CHAIN_ID, FACTORY, RPC, addressOf } from "./domain.js";

export const tokenABI = new Interface([
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address,address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)"
]);
export const limitABI = new Interface(abi);
const factoryABI = new Interface(["function getPair(address,address) view returns (address)"]);
const symbolABI = new Interface(["function symbol() view returns (bytes32)"]);
const zero = "0x0000000000000000000000000000000000000000";
let requestID = 0;

export function createReader(getWallet) {
  return async (method, params = []) => {
    const wallet = getWallet();
    if (wallet && (await wallet.request({ method: "eth_chainId" }).catch(()=>"0x0")) === toQuantity(CHAIN_ID)) {
      try {
        return await wallet.request({ method, params });
      } catch (error) {
        // Some wallets restrict log range and read methods. Use the public QKI RPC for reads.
        if (error.code === 3 || error.data?.startsWith?.("0x")) throw error;
      }
    }
    const id = ++requestID;
    let response;
    try {
      response = await fetch(RPC, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
        signal: AbortSignal.timeout(7500)
      });
    } catch {
      throw new Error("QKI 节点暂时不可达。连接 QKI 钱包后也可读取。");
    }
    if (!response.ok) throw new Error("QKI 节点暂时不可达。");
    const reply = await response.json();
    if (reply.error || reply.id !== id) throw Object.assign(new Error("QKI 请求失败。请检查链上数据或稍后重试。"),
      {data:reply.id===id?reply.error?.data:undefined});
    return reply.result;
  };
}

export async function call(read, abi, to, method, params = [], block = "latest") {
  const response = await read("eth_call", [{ to, data: abi.encodeFunctionData(method, params) }, block]);
  return abi.decodeFunctionResult(method, response);
}

export async function checkDeployment(read) {
  const [chain, code] = await Promise.all([
    read("eth_chainId"), read("eth_getCode", [CONTRACT, "latest"])
  ]);
  if (BigInt(chain) !== CHAIN_ID || !code || code === "0x" || keccak256(code) !== RUNTIME_HASH) {
    throw new Error("限价合约的链或字节码不匹配，签名已阻止。");
  }
}

export async function readToken(read, address) {
  const [decimalsResult, symbolResult] = await Promise.all([
    call(read, tokenABI, address, "decimals"),
    read("eth_call", [{ to: address, data: tokenABI.encodeFunctionData("symbol") }, "latest"]).catch(() => null)
  ]);
  const decimals = Number(decimalsResult[0]);
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 77) throw new Error("代币精度超出了页面支持范围。");
  let symbol = address.slice(0, 6) + "…" + address.slice(-4);
  if (symbolResult) {
    try {
      let label;
      try { [label] = tokenABI.decodeFunctionResult("symbol", symbolResult); }
      catch { [label] = symbolABI.decodeFunctionResult("symbol", symbolResult); }
      if (label.startsWith("0x") && label.length === 66) {
        const bytes = label.slice(2).match(/../g).map(x => parseInt(x,16));
        label = new TextDecoder().decode(Uint8Array.from(bytes)).replace(/\x00.*$/, "");
      }
      if (label.trim()) symbol = label.trim().slice(0, 16);
    } catch {
      // The token address still identifies the token when symbol is unavailable.
    }
  }
  return { address, symbol, decimals };
}

export async function requirePair(read, from, to, block="latest") {
  const [pair] = await call(read, factoryABI, FACTORY, "getPair", [from, to], block);
  if (pair === zero) throw new Error("这两个代币没有 QKSwap V2 直接交易池。");
  return pair;
}

export function readableError(error) {
  if (Number(error?.code) === 4001) return "本次钱包请求已取消。";
  if (error?.code === "ACTION_REJECTED") return "本次钱包请求已取消。";
  const text = error?.message || String(error);
  if (/insufficient funds/i.test(text)) return "钱包 A 的 QKI Gas 余额不足。";
  if (/execution reverted|CALL_EXCEPTION/i.test(text)) return "合约预估回滚。请核对订单状态、交易池和钱包余额。";
  return text.slice(0, 190);
}
