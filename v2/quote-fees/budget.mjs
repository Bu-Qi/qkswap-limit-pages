// Offline budget calculator and a read-only candidate search. No signer and no broadcast path.
import { findPart } from "../lib/search.mjs";
import { toQuantity } from "ethers";

const price = 400_000_000_000n;
const perFill = 250_000_000_000_000_000n;
const perDay = 5_000_000_000_000_000_000n;
function uint(n) {
  if (typeof n !== "bigint" || n < 0n) throw Error("expected unsigned bigint");
  return n;
}

// spentWei must include all today's confirmed fees, including failed transactions.
// reservedWei covers unresolved submissions for the same B, across all services.
export function budgetFor(estimate, {spentWei, reservedWei, nativeWei}) {
  if (uint(estimate) === 0n) throw Error("missing gas estimate");
  const used = uint(spentWei) + uint(reservedWei);
  const gasLimit = (estimate * 120n + 99n) / 100n;
  const maxWei = gasLimit * price;
  const funds = uint(nativeWei);
  const reason = maxWei > perFill ? "fill-cap" : used + maxWei > perDay ? "day-cap"
    : maxWei + reservedWei > funds ? "gas-balance" : null;
  return {estimate, gasLimit, gasPrice:price, maxWei, reason};
}

// Inputs must refer to the same block and a verified new order book. Caller supplies
// a read-only provider, the new ABI and immutable addresses. Never accepts a signer.
// Querying a different amount always rechecks both the net price and the gas budget.
export async function previewPart({rpc, abi, address, executor, block, order, remaining,
                                  available, budget}) {
  const tag = toQuantity(block.number);
  const result = new Map();
  const seen = [];
  if (!block.hash || BigInt(await rpc.send("eth_chainId",[])) !== 20181205n) throw Error("wrong chain or block");
  if (uint(remaining) > uint(order.amountIn) || !uint(order.minFill) || !uint(order.minOut)) throw Error("invalid order");
  const verifyBlock=async()=>{
    const b=await rpc.send("eth_getBlockByNumber",[tag,false]);
    if (b?.hash !== block.hash) throw Error("block changed");
  };
  await verifyBlock();
  const candidate = await findPart(remaining, order.minFill, uint(available), async part=>{
    const req = {to:address,from:executor,gas:toQuantity(perFill/price),gasPrice:toQuantity(price),
      data:abi.encodeFunctionData("fillOrder",[order,part,remaining])};
    try {
      const raw=await rpc.send("eth_call",[req,tag]);
      const [out]=abi.decodeFunctionResult("fillOrder",raw);
      if(out*order.amountIn < order.minOut*part){
        seen.push({part,reason:"limit"});
        return 0n;
      }
      const estimate=BigInt(await rpc.send("eth_estimateGas",[req,tag]));
      const check=budgetFor(estimate,budget);
      seen.push({part,...check});
      if(check.reason)return 0n;
      result.set(part,check);
      return out;
    }catch(e){
      if(e.code!=="CALL_EXCEPTION" && !/execution reverted|out of gas|gas required exceeds allowance/i.test(e.message))throw e;
      seen.push({part,reason:"reverted"});
      return 0n;
    }
  });
  await verifyBlock();
  return {selected:candidate?{...candidate,...result.get(candidate.size)}:null, attempts:seen};
}
