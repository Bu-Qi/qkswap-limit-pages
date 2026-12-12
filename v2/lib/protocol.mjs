import { closeSync, fsyncSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import {
  Contract, FetchRequest, Interface, JsonRpcProvider, Wallet, getAddress, getBytes, parseUnits, hexlify, zeroPadValue, keccak256, parseEther
} from "ethers";

export const CHAIN_ID = 20181205n;
export const ROUTER = getAddress("0x3c91fd5247b050a1536f24d012a17a618eefbfca");
export const FACTORY = getAddress("0x4cb5b19e8316743519072170886355b0e2c717cf");
export const TREASURY = getAddress("0xe3D2cc908CB0702A9e349F83c79A5bfb43df84Fa");
export const artifact = readJson(new URL("../artifacts/QKSwapLimitOrders.json", import.meta.url));
export const orderInterface = new Interface(artifact.abi);

export function readJson(path, fallback) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT" && arguments.length === 2) return fallback;
    throw error;
  }
}

export function saveJson(path, value) {
  const temporary = path + "." + randomUUID();
  try {
    const file = openSync(temporary, "wx", 0o600);
    try {
      writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
      fsyncSync(file);
    } finally {
      closeSync(file);
    }
    renameSync(temporary, path);
    const directory = openSync(dirname(path), "r");
    try {
      fsyncSync(directory);
    } finally {
      closeSync(directory);
    }
  } finally {
    rmSync(temporary, { force: true });
  }
}

export function getProvider(url) {
  const request = new FetchRequest(url);
  request.timeout = 6500;
  return new JsonRpcProvider(request, { chainId: Number(CHAIN_ID), name: "qki" }, { staticNetwork: true });
}

export async function checkNetwork(provider) {
  const result = await provider.send("eth_chainId", []);
  if (BigInt(result) !== CHAIN_ID) throw new Error("RPC is not QKI");
  const router = new Contract(ROUTER, ["function factory() view returns (address)"], provider);
  if (getAddress(await router.factory()) !== FACTORY || await provider.getCode(FACTORY) === "0x") {
    throw new Error("QKSwap factory verification failed");
  }
}

// The compiler emits immutable references by AST id in declaration order.
export function runtimeHash(factory, executor, treasury) {
  const code = getBytes(artifact.deployedBytecode);
  const words = [factory, executor, treasury].map(a => getBytes(zeroPadValue(getAddress(a),32)));
  const groups = Object.values(artifact.immutableReferences);
  if (groups.length !== words.length) throw new Error("Review contract immutables");
  groups.forEach((ranges, i) => {
    for (const { start, length } of ranges) {
      if (length !== 32) throw new Error("Unexpected word length");
      code.set(words[i], start);
    }
  });
  return keccak256(hexlify(code));
}

export async function checkDeployment(provider, address, executor) {
  const target = getAddress(address);
  const contract = new Contract(target, artifact.abi, provider);
  const code = await provider.getCode(target);
  if (keccak256(code) !== runtimeHash(FACTORY,executor,TREASURY)) throw new Error("Unexpected contract or immutable parameters");
  const [factory, wallet, treasury] = await Promise.all([contract.factory(), contract.executor(), contract.treasury()]);
  if (factory !== FACTORY || wallet !== getAddress(executor) || treasury !== TREASURY) throw new Error("Unexpected recipients or factory");
  return contract;
}

export async function getExecutor(config) {
  const encrypted = readFileSync(config.keystore, "utf8");
  const password = readFileSync(config.passwordFile, "utf8").trim();
  const wallet = await Wallet.fromEncryptedJson(encrypted, password);
  if (wallet.address !== getAddress(config.executorAddress)) throw new Error("Wallet B does not match executor address");
  return wallet;
}

export async function gasFor(provider, request, config, deployment = false) {
  const gasPrice = parseUnits(String(config.gasPriceGwei), "gwei");
  if (gasPrice <= 0n || gasPrice > parseUnits("400","gwei")) throw new Error("Gas price above the approved cap");
  const estimate = await provider.estimateGas(request);
  const gasLimit = (estimate * 120n + 99n) / 100n;
  const cap = deployment ? config.deploymentCapQki : config.fillCapQki;
  if (gasLimit * gasPrice > parseEther(String(cap))) throw new Error("Gas above budget");
  return { gasLimit, gasPrice, type: 0 };
}

export function errorLabel(error) {
  if (error.revert?.name) return error.revert.name;
  try {
    if (typeof error.data === "string") {
      const parsed = orderInterface.parseError(error.data);
      if (parsed) return parsed.name;
    }
  } catch {
    // A token or router may return a different error format.
  }
  return error.code ?? error.name ?? "Error";
}
