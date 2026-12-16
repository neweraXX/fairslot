import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
const assets = join(import.meta.dirname, "..", "dist", "assets");
const html = await readFile(join(import.meta.dirname, "..", "dist", "index.html"), "utf8");
const files = await readdir(assets);
const scripts = files.filter((file) => file.endsWith(".js"));
const sources = await Promise.all(scripts.map((file) => readFile(join(assets, file))));
const bundle = sources.map((source) => source.toString("utf8")).join("\n");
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
const mainName = html.match(/<script[^>]+src="\.\/assets\/([^"/]+\.js)"/)?.[1];
const privyName = scripts.find((file) => /^privy-runtime-[^/]+\.js$/.test(file));
if (!mainName || !privyName) throw new Error("Missing main or lazy Privy chunk");
const main = sources[scripts.indexOf(mainName)];
const privy = sources[scripts.indexOf(privyName)];
if (!privy || !main) throw new Error("Missing production chunk");
const preloaded = [...html.matchAll(/rel="modulepreload"[^>]+href="\.\/assets\/([^"/]+\.js)"/g)]
  .map((match) => match[1]);
for (const file of [mainName, ...preloaded]) {
  if (file === privyName) throw new Error(`Privy preloaded: ${file}`);
}
for (const marker of ["auth.privy.io", "PrivyProvider", "privy-auth"]) {
  for (const file of [mainName, ...preloaded]) {
    const source = sources[scripts.indexOf(file)];
    if (source?.toString("utf8").includes(marker))
      throw new Error(`Initial chunk ${file} contains Privy SDK marker: ${marker}`);
    if (source && /from["']\.\/privy-runtime-/.test(source.toString("utf8")))
      throw new Error(`Initial chunk ${file} statically imports Privy`);
  }
}
console.log(`Production bundle check passed (${files.length} assets).`);
console.log(`Main ${mainName}: ${gzipSync(main).byteLength} bytes gzip`);
console.log(`Privy ${privyName}: ${gzipSync(privy).byteLength} bytes gzip`);
