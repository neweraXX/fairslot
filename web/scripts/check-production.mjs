import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
const assets = join(import.meta.dirname, "..", "dist", "assets");
const files = await readdir(assets);
const bundle = (
  await Promise.all(files.map((file) => readFile(join(assets, file), "utf8")))
).join("\n");
for (const forbidden of [
  "__states",
  "VITE_MOCK",
  "Mock mode",
  "sample offers are illustrative",
  "UnsupportedFakeRpc",
  "MockRelayBusy",
  "bookedBeforeStart",
]) {
  if (bundle.includes(forbidden))
    throw new Error(
      `Production bundle contains development-only text: ${forbidden}`,
    );
}
console.log(`Production bundle check passed (${files.length} assets).`);
