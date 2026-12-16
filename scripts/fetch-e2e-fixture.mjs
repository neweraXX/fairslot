// One-off: records the raw chain data of the 16 Dec 2026 web E2E pair (book + cancel) into a fixture,
// so generate-attempts.mjs can stay offline. Usage: RPC_URL=... node scripts/fetch-e2e-fixture.mjs
import { writeFileSync } from "node:fs";

const rpcUrl = process.env.RPC_URL ?? "https://atlantic.dplabs-internal.com";
const owner = "0x26816C04cA8c632a6D449306dc7D991615402DEB";
const hashes = {
  book: "0x3dd079190ede914ce141ef87745e5028a72955e5465ec3bb516d201d5d0c3485",
  cancel: "0x78512cd6cc6adb7578b4fe2de1b09febb0588a06e3e62f49b8247e405c8c4a85",
};
const call = async (method, params) => {
  const response = await fetch(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const json = await response.json();
  if (json.error) throw new Error(`${method}: ${JSON.stringify(json.error)}`);
  return json.result;
};
const hex = (n) => `0x${n.toString(16)}`;
const steps = {};
for (const [name, hash] of Object.entries(hashes)) {
  const [tx, receipt] = await Promise.all([
    call("eth_getTransactionByHash", [hash]),
    call("eth_getTransactionReceipt", [hash]),
  ]);
  const n = BigInt(receipt.blockNumber);
  const [block, before, after] = await Promise.all([
    call("eth_getBlockByNumber", [hex(n), false]),
    call("eth_getBalance", [owner, hex(n - 1n)]),
    call("eth_getBalance", [owner, hex(n)]),
  ]);
  steps[name] = {
    hash, blockNumber: Number(n), blockHash: block.hash,
    ownerProsBefore: BigInt(before).toString(), ownerProsAfter: BigInt(after).toString(),
    tx: { from: tx.from, to: tx.to, type: tx.type, payer: tx.payer, input: tx.input },
    receipt: { status: receipt.status, logs: receipt.logs, gasUsed: receipt.gasUsed },
  };
}
const out = {
  note: "Raw chain data of the web E2E on the public site, 16 Dec 2026 (see evidence/e2e-web-2026-12-16.md)",
  owner, steps,
};
writeFileSync("sdk/test/fixtures/e2e-web-2026-12-16.json", `${JSON.stringify(out, null, 2)}\n`);
console.log("wrote sdk/test/fixtures/e2e-web-2026-12-16.json");
