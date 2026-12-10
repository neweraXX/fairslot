// Run inside Docker from the repository root. It imports the unmodified starter kit only to make test data.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
const commit = (await readFile("_ref/evidence/STARTER_COMMIT", "utf8")).trim();
const kit = await import(
  pathToFileURL(resolve("_ref/starter/sponsored_tx.js")).href
);
const { Wallet } = await import("ethers");
const tx = {
  chainId: 688689n,
  nonce: 4n,
  maxPriorityFeePerGas: 0n,
  maxFeePerGas: 2_000_000_000n,
  gasLimit: 21000n,
  to: "0x0000000000000000000000000000000000000002",
  value: 1n,
  data: "0x",
  accessList: [],
  payer: "0x0000000000000000000000000000000000000003",
  payerData: "0x1234",
};
const dummyKey =
  "0x0000000000000000000000000000000000000000000000000000000000000001";
const signed = kit.signSponsoredTransaction(new Wallet(dummyKey), tx);
const vector = {
  source:
    "_ref/starter/sponsored_tx.js (called only as a vector oracle; no implementation copied)",
  starterCommit: commit,
  generatedAt: "offline Docker run",
  testKey: "public deterministic test key; never use on a network",
  vectors: [
    {
      tx,
      raw: signed.raw,
      hash: signed.hash,
      sender: signed.sender,
      digest: kit.senderDigest(tx, "0x1234"),
    },
  ],
};
await mkdir("sdk/test/vectors", { recursive: true });
await writeFile(
  "sdk/test/vectors/starter.json",
  JSON.stringify(
    vector,
    (_, v) => (typeof v === "bigint" ? v.toString() : v),
    2,
  ) + "\n",
);
