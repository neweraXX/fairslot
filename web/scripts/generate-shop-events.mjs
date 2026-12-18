// Scans the Book contract's logs once (1,000-block ranges, the RPC maximum, throttled below the public
// limit of 500 requests per 5 minutes) and writes a static snapshot that the statistics page loads instead of
// re-scanning ~480 ranges on every visit. Usage (needs network):  RPC_URL=... node scripts/generate-shop-events.mjs
import { readFileSync, writeFileSync } from "node:fs";

const rpcUrl = process.env.RPC_URL ?? "https://atlantic.dplabs-internal.com";
const book = "0x19f36BcE7eD1837922262F54fcb704EE8aCb826c";
const deployBlock = 34298673;
const range = 1000;
const gapMs = Number(process.env.GAP_MS ?? "800");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function call(method, params) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const response = await fetch(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    if (response.status === 429) { await sleep(5_000 * (attempt + 1)); continue; }
    const json = await response.json();
    if (json.error) throw new Error(`${method}: ${JSON.stringify(json.error)}`);
    return json.result;
  }
  throw new Error(`${method}: still rate limited after retries`);
}

const latest = Number(BigInt(await call("eth_blockNumber", [])));
// INCREMENTAL=1 keeps the logs already in the snapshot and only scans the blocks after its syncedTo.
let logs = [];
let startBlock = deployBlock;
if (process.env.INCREMENTAL === "1") {
  const previous = JSON.parse(readFileSync("public/shop-events.json", "utf8"));
  logs = previous.logs;
  startBlock = previous.syncedTo + 1;
}
const seen = new Set(logs.map((row) => `${row.transactionHash}:${row.logIndex}`));
for (let from = startBlock; from <= latest; from += range) {
  const to = Math.min(from + range - 1, latest);
  const rows = await call("eth_getLogs", [{
    address: book, fromBlock: `0x${from.toString(16)}`, toBlock: `0x${to.toString(16)}`,
  }]);
  for (const row of rows) {
    if (seen.has(`${row.transactionHash}:${Number(BigInt(row.logIndex))}`)) continue;
    logs.push({
      transactionHash: row.transactionHash, logIndex: Number(BigInt(row.logIndex)),
      blockNumber: Number(BigInt(row.blockNumber)), address: row.address, topics: row.topics, data: row.data,
    });
  }
  if ((from - startBlock) / range % 50 === 0) console.log(`scanned to ${to} of ${latest}, ${logs.length} logs`);
  await sleep(gapMs);
}
const out = {
  schemaVersion: 1, chainId: 688689, book, deployBlock, syncedTo: latest,
  generatedAt: new Date().toISOString().slice(0, 10), logs,
};
writeFileSync("public/shop-events.json", `${JSON.stringify(out)}\n`);
console.log(`wrote public/shop-events.json: ${logs.length} logs, synced to block ${latest}`);
