import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { compile, compilerInput, compiledContract } from "../compile.mjs";

const name = "QKSwapQuoteFeeOrders";
const path = "contracts/" + name + ".sol";
const sources = { [path]: readFileSync(path, "utf8") };
const artifact = compiledContract(compile(sources), path, name);
const out = "artifacts/quote-fees";
mkdirSync(out, { recursive: true });
for (const [file, value] of [["standard-input", compilerInput(sources)], [name, artifact]]) {
  writeFileSync(out + "/" + file + ".json", JSON.stringify(value, null, 2) + "\n");
}
console.log(artifact.compiler, "runtime bytes", (artifact.deployedBytecode.length - 2) / 2);
