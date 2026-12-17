// Deploys FairSlotVoucherSponsor on Atlantic, sets voucher signer, allowed calls and limits, and funds a tiny
// vault amount to prove the Registry accepts the contract (ERC-165 probes). Never prints a key.
import { readFileSync, writeFileSync } from "node:fs";
import { createPublicClient, createWalletClient, defineChain, http, parseEther } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const RPC = process.env.RPC_URL ?? "https://atlantic.dplabs-internal.com";
const REGISTRY = "0x6971878d08a820dcd2ac83a879752788ade4f6c5";
const BOOK = "0x19f36BcE7eD1837922262F54fcb704EE8aCb826c";
const FUND = parseEther(process.env.FUND_PROS ?? "0.001");
const GWEI = 1_000_000_000n;
// Provisional caps (book ~338k + willPay ~94k + calldata); measured values replace them at S2.
const GAS_CAPS = { book: 700_000n, cancel: 350_000n, rate: 350_000n };
const MAX_TX_PER_SENDER = 12n;
const MAX_BUDGET_PER_SENDER = MAX_TX_PER_SENDER * GAS_CAPS.book * GWEI;
const BUCKET_CAP = 15_000_000_000_000_000n; // 0.015 PROS per bucket, 64 buckets: at most ~0.96 PROS in total
const chain = defineChain({ id: 688689, name: "Pharos Atlantic",
  nativeCurrency: { name: "PROS", symbol: "PROS", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const asKey = (value, name) => {
  if (!value) throw new Error(`${name} is not set`);
  return value.trim().startsWith("0x") ? value.trim() : `0x${value.trim()}`;
};
const account = privateKeyToAccount(asKey(process.env.PRIVATE_KEY_DEPLOYER, "PRIVATE_KEY_DEPLOYER"));
const signer = privateKeyToAccount(asKey(process.env.VOUCHER_SIGNER_KEY, "VOUCHER_SIGNER_KEY"));
const pub = createPublicClient({ chain, transport: http() });
const wallet = createWalletClient({ account, chain, transport: http() });
const art = JSON.parse(readFileSync("out/FairSlotVoucherSponsor.sol/FairSlotVoucherSponsor.json", "utf8"));
const fee = { maxFeePerGas: 2n * GWEI, maxPriorityFeePerGas: 0n };
const log = { startedAt: new Date().toISOString(), chainId: 688689, steps: [] };

async function send(label, fn) {
  const hash = await fn();
  const r = await pub.waitForTransactionReceipt({ hash, timeout: 90_000 });
  log.steps.push({ label, hash, status: r.status, block: Number(r.blockNumber), gasUsed: Number(r.gasUsed) });
  console.log(label, hash, r.status, "gas", r.gasUsed);
  if (r.status !== "success") throw new Error(`${label} failed`);
  return r;
}

const before = await pub.getBalance({ address: account.address });
const deploy = await send("deploy", () => wallet.deployContract({
  abi: art.abi, bytecode: art.bytecode.object, args: [BOOK, REGISTRY], ...fee }));
const sponsor = deploy.contractAddress;
Object.assign(log, { sponsor, book: BOOK, registry: REGISTRY, owner: account.address, voucherSigner: signer.address });
const call = (functionName, args = [], value) =>
  wallet.writeContract({ address: sponsor, abi: art.abi, functionName, args, value, ...fee });
await send("setVoucherSigner", () => call("setVoucherSigner", [signer.address]));
await send("setLimits", () => call("setLimits", [MAX_TX_PER_SENDER, MAX_BUDGET_PER_SENDER, BUCKET_CAP]));
const selectors = { book: "0x8ea1a89f", cancel: "0x48698ebf", rate: "0x93962eea" };
for (const [name, selector] of Object.entries(selectors)) {
  await send(`setAllowed ${name}`, () => call("setAllowed", [selector, GAS_CAPS[name], true]));
}
try {
  await send("fundVault (ERC-165 probes run inside lockFor)", () => call("fundVault", [], FUND));
  log.fundVault = "accepted";
} catch (error) {
  log.fundVault = `rejected: ${String(error.shortMessage ?? error.message).slice(0, 300)}`;
  console.log("fundVault rejected:", log.fundVault);
}
const registryAbi = [
  { type: "function", name: "lockedBalanceOf", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] },
];
log.lockedBalanceOf = String(await pub.readContract({ address: REGISTRY, abi: registryAbi, functionName: "lockedBalanceOf", args: [sponsor] }));
log.supports = {};
for (const id of ["0x01ffc9a7", "0xffffffff", "0x1e0cf379"]) {
  log.supports[id] = await pub.readContract({ address: sponsor, abi: art.abi, functionName: "supportsInterface", args: [id] });
}
log.limits = { maxTxPerSender: String(MAX_TX_PER_SENDER), maxBudgetPerSender: String(MAX_BUDGET_PER_SENDER),
  bucketCap: String(BUCKET_CAP), gasCaps: Object.fromEntries(Object.entries(GAS_CAPS).map(([k, v]) => [k, String(v)])) };
log.deployerSpentWei = String(before - (await pub.getBalance({ address: account.address })));
console.log(JSON.stringify({ sponsor, voucherSigner: signer.address, lockedBalanceOf: log.lockedBalanceOf, supports: log.supports }));
writeFileSync(process.argv[2] ?? "fairslotvouchersponsor-deploy.json", JSON.stringify(log, null, 2));
