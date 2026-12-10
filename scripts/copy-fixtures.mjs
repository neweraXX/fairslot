import { readFile, mkdir, writeFile, copyFile } from "node:fs/promises";
await mkdir("sdk/test/fixtures", { recursive: true });
const txRows = JSON.parse(
  await readFile("_ref/evidence/atlantic-0x53-txs.json", "utf8"),
);
const txs = new Map(
  txRows
    .filter((x) => x.method === "eth_getTransactionByHash")
    .map((x) => [x.hash, x.result]),
);
const receipts = txRows
  .filter((x) => x.method === "eth_getTransactionReceipt")
  .map((x) => x.result);
const evidence = [...txs].map(([hash, tx]) => ({
  hash,
  tx,
  receipt: receipts.find((r) => r.transactionHash === hash) ?? null,
}));
await writeFile(
  "sdk/test/fixtures/atlantic-0x53-txs.json",
  JSON.stringify(evidence, null, 2) + "\n",
);
for (const name of [
  "app-smoke-1.json",
  "b-control.json",
  "challenge-01-isolation.json",
  "challenge-02-ledger-forensics.json",
])
  await copyFile(`_ref/evidence/${name}`, `sdk/test/fixtures/${name}`);
