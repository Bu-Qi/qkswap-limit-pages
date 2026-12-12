import { formatEther, getAddress } from "ethers";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { CHAIN_ID, checkDeployment, checkNetwork, errorLabel, getExecutor, getProvider, readJson } from "./lib/protocol.mjs";
import { OrderWatcher } from "./lib/order-watcher.mjs";

const [configFile, action] = process.argv.slice(2);
if (!configFile || (action && action !== "--check")) throw new Error("Usage: node watch.mjs CONFIG [--check]");
const config = readJson(configFile);
if(config.broadcast===true && (!config.fillCapQki || !config.dailyCapQki)) throw Error("Explicit live gas caps required");
const provider = getProvider(config.rpcUrl);
const executor = getAddress(config.executorAddress);
const log = (event, fields = {}) => console.log(JSON.stringify({ at: new Date().toISOString(), event, ...fields }));
const stop = new AbortController();
process.on("SIGINT", () => stop.abort());
process.on("SIGTERM", () => stop.abort());

try {
  await checkNetwork(provider);
  const deployment = readJson(join(config.stateDir, "deployment.json"), null);
  if (deployment && (deployment.chainId !== Number(CHAIN_ID) ||
      !Number.isSafeInteger(deployment.deploymentBlock) || deployment.deploymentBlock < 1)) {
    throw new Error("Invalid deployment manifest");
  }
  const contract = deployment ? await checkDeployment(provider, deployment.contractAddress, executor) : null;
  if (action === "--check") {
    const signer = config.broadcast === true ? await getExecutor(config) : null;
    log("preflight-ok", {
      chainId: Number(CHAIN_ID), executor: signer?.address ?? executor, keyChecked: !!signer, balanceQki: formatEther(await provider.getBalance(executor)),
      contract: deployment?.contractAddress ?? null
    });
  } else {
    if (!contract) throw new Error("Deploy the order contract before starting the watcher");
    const signer = config.broadcast === true ? await getExecutor(config) : null;
    const watcher = new OrderWatcher({ provider, contract, signer, config, deployment, log });
    log("started", { contract: deployment.contractAddress, executor, mode: signer ? "live" : "observe" });
    while (!stop.signal.aborted) {
      try {
        await watcher.tick();
      } catch (error) {
        log("watch-error", { error: errorLabel(error) });
      }
      await setTimeout(config.pollMs, undefined, { signal: stop.signal }).catch(error => {
        if (error.name !== "AbortError") throw error;
      });
    }
  }
} finally {
  provider.destroy();
}
