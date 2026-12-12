import { existsSync } from "node:fs";
import { join } from "node:path";
import { ContractFactory, Transaction, parseUnits, parseEther, formatEther, formatUnits, getAddress, getCreateAddress, keccak256 } from "ethers";
import {
  artifact, CHAIN_ID, FACTORY, TREASURY, runtimeHash, checkDeployment, checkNetwork, errorLabel, gasFor,
  getExecutor, getProvider, readJson, saveJson
} from "./lib/protocol.mjs";

const [configPath, action] = process.argv.slice(2);
if (!configPath || !["--quote", "--send"].includes(action)) {
  throw new Error("Usage: node deploy.mjs CONFIG [--quote|--send]");
}
const config = readJson(configPath);
const provider = getProvider(config.rpcUrl);
const address = getAddress(config.executorAddress);
const manifestPath = join(config.stateDir, "deployment.json");
const pendingPath = join(config.stateDir, "deployment-pending.json");

async function deploy() {
  await checkNetwork(provider);
  if (existsSync(manifestPath)) {
    const manifest = readJson(manifestPath);
    await checkDeployment(provider, manifest.contractAddress, address);
    console.log(JSON.stringify(manifest));
    return;
  }

  const bytecode = new ContractFactory(artifact.abi, artifact.bytecode);
  const create = await bytecode.getDeployTransaction(FACTORY, address, TREASURY);
  if (action === "--quote") {
    const terms = await gasFor(provider, { ...create, from: address }, { ...config, deploymentCapQki: config.deploymentCapQki ?? "50" }, true);
    const balance = await provider.getBalance(address);
    console.log(JSON.stringify({
      address, treasury: TREASURY, initHash: keccak256(create.data), gasLimit: terms.gasLimit.toString(), gasPriceGwei: formatUnits(terms.gasPrice, "gwei"),
      maxFeeQki: formatEther(terms.gasLimit * terms.gasPrice), balanceQki: formatEther(balance)
    }));
    return;
  }

  if (!config.deploymentCapQki || config.confirmDeploymentHash !== keccak256(create.data)) throw new Error("Expected deployment hash approval missing");
  const wallet = await getExecutor(config);
  let pending = readJson(pendingPath, null);
  if (pending && (pending.executor !== address || pending.bytecodeHash !== keccak256(create.data))) {
    throw new Error("Saved deployment belongs to another version or wallet");
  }
  if (!pending) {
    const [terms, nonce, current, balance] = await Promise.all([
      gasFor(provider, { ...create, from: address }, config, true),
      provider.getTransactionCount(address, "pending"),
      provider.getTransactionCount(address, "latest"),
      provider.getBalance(address)
    ]);
    if (nonce !== current) throw new Error("Resolve wallet B's existing pending transaction first");
    if (balance < terms.gasLimit * terms.gasPrice) throw new Error("Wallet B needs QKI for deployment gas");
    const raw = await wallet.signTransaction({ ...create, ...terms, nonce, chainId: CHAIN_ID });
    pending = {
      executor: address, bytecodeHash: keccak256(create.data), nonce,
      hash: keccak256(raw), raw, expected: getCreateAddress({ from: address, nonce })
    };
    saveJson(pendingPath, pending);
  }

  const decoded = Transaction.from(pending.raw);
  if (decoded.type !== 0 || decoded.from !== address || decoded.to !== null || decoded.value !== 0n ||
      decoded.chainId !== CHAIN_ID || decoded.hash !== pending.hash || decoded.data !== create.data ||
      decoded.nonce !== pending.nonce || decoded.gasPrice !== parseUnits(String(config.gasPriceGwei),"gwei") ||
      decoded.gasPrice > parseUnits("400","gwei") || decoded.gasPrice * decoded.gasLimit > parseEther(String(config.deploymentCapQki)) ||
      getCreateAddress({from:address,nonce:decoded.nonce}) !== pending.expected) throw Error("Deployment transaction mismatch");
  if (!(await provider.getTransactionReceipt(pending.hash))) {
    if (!(await provider.getTransaction(pending.hash))) {
      if ((await provider.getTransactionCount(address,"pending"))!==pending.nonce) throw Error("Check deployment nonce");
      console.log(JSON.stringify({event:"deployment-broadcast",hash:pending.hash,expected:pending.expected}));
      try {
        await provider.broadcastTransaction(pending.raw);
      } catch (error) {
        if (!(await provider.getTransaction(pending.hash)) && !(await provider.getTransactionReceipt(pending.hash))) {
          throw new Error("Deployment broadcast needs reconciliation: " + errorLabel(error));
        }
      }
    }
  }

  const receipt = await provider.waitForTransaction(pending.hash, 1, 90_000);
  if (receipt?.status !== 1 || receipt.contractAddress !== pending.expected) {
    throw new Error("Deployment has no successful matching receipt");
  }
  await checkDeployment(provider, receipt.contractAddress, address);
  const manifest = {
    chainId: Number(CHAIN_ID), contractAddress: receipt.contractAddress,
    deploymentBlock: receipt.blockNumber, transactionHash: receipt.hash,
    runtimeHash: runtimeHash(FACTORY,address,TREASURY), treasury: TREASURY, executor: address,
    gasUsed: receipt.gasUsed.toString(), gasPriceGwei: formatUnits(receipt.gasPrice,"gwei"), feeQki: formatEther(receipt.fee)
  };
  saveJson(manifestPath, manifest);
  console.log(JSON.stringify(manifest));
}

try {
  await deploy();
} catch (e) {
  console.error("Deploy check",errorLabel(e),String(e.shortMessage ?? e.message).split(" (")[0].slice(0,95));
  process.exitCode = 1;
} finally {
  provider.destroy();
}
