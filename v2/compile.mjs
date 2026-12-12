import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import solc from "solc";

export function compilerInput(sources) {
  return {
    language: "Solidity",
    sources: Object.fromEntries(Object.entries(sources).map(([name, content]) => [name, { content }])),
    settings: {
      evmVersion: "istanbul",
      viaIR: true,
      optimizer: { enabled: true, runs: 200 },
      outputSelection: {
        "*": { "*": ["abi", "evm.bytecode.object", "evm.deployedBytecode.object", "evm.deployedBytecode.immutableReferences"] }
      }
    }
  };
}
export function compile(sources) {
  const result = JSON.parse(solc.compile(JSON.stringify(compilerInput(sources))));
  const errors = (result.errors ?? []).filter(error => error.severity === "error");
  if (errors.length) throw new Error(errors.map(error => error.formattedMessage).join("\n"));
  return result.contracts;
}

export function compiledContract(result, source, name) {
  const { abi, evm } = result[source][name];
  return {
    compiler: solc.version(),
    abi,
    bytecode: "0x" + evm.bytecode.object,
    deployedBytecode: "0x" + evm.deployedBytecode.object,
    immutableReferences: evm.deployedBytecode.immutableReferences
  };
}

if (import.meta.url === new URL(process.argv[1], "file:").href) {
  const source = "contracts/QKSwapLimitOrders.sol";
  const contracts = compile({ [source]: readFileSync(source, "utf8") });
  mkdirSync("artifacts", { recursive: true });
  writeFileSync("artifacts/standard-input.json",JSON.stringify(compilerInput({[source]:readFileSync(source,"utf8")}),null,2)+"\n");
  writeFileSync("artifacts/QKSwapLimitOrders.json",
    JSON.stringify(compiledContract(contracts, source, "QKSwapLimitOrders"), null, 2) + "\n");
}
