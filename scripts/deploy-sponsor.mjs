// Deploys FairSlotSponsor on Atlantic, sets manager and allowed calls, and funds a tiny vault
// amount to prove the Registry accepts the contract (ERC-165 probes). Never prints the key.
import { readFileSync, writeFileSync } from "node:fs";
import { createPublicClient, createWalletClient, defineChain, http, parseEther } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const RPC = process.env.RPC_URL ?? "https://atlantic.dplabs-internal.com";
const REGISTRY = "0x6971878d08a820dcd2ac83a879752788ade4f6c5";
const BOOK = "0x19f36BcE7eD1837922262F54fcb704EE8aCb826c";
const MANAGER = process.env.MANAGER ?? "0x0920782cded69C7Ae005750796b4C25d2586E5E7";
const FUND = parseEther(process.env.FUND_PROS ?? "0.001");
const GAS_CAPS = { book: 800_000n, cancel: 400_000n, rate: 400_000n };
const chain = defineChain({ id: 688689, name: "Pharos Atlantic",
  nativeCurrency: { name: "PROS", symbol: "PROS", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const key = process.env.PRIVATE_KEY_DEPLOYER;
if (!key) throw new Error("PRIVATE_KEY_DEPLOYER is not set");
const account = privateKeyToAccount(key.startsWith("0x") ? key : `0x${key}`);
const pub = createPublicClient({ chain, transport: http() });
const wallet = createWalletClient({ account, chain, transport: http() });
const art = JSON.parse(readFileSync("out/FairSlotSponsor.sol/FairSlotSponsor.json", "utf8"));
const fee = { maxFeePerGas: 2_000_000_000n, maxPriorityFeePerGas: 0n };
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
log.sponsor = sponsor; log.book = BOOK; log.registry = REGISTRY; log.owner = account.address;
const call = (functionName, args = [], value) => wallet.writeContract({ address: sponsor, abi: art.abi, functionName, args, value, ...fee });
await send("setManager", () => call("setManager", [MANAGER]));
const selectors = { book: "0x8ea1a89f", cancel: "0x48698ebf", rate: "0x93962eea" };
for (const [name, sel] of Object.entries(selectors)) {
  await send(`setAllowed ${name}`, () => call("setAllowed", [sel, GAS_CAPS[name], true]));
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
  { type: "function", name: "maxGasPriceOf", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] },
];
log.lockedBalanceOf = String(await pub.readContract({ address: REGISTRY, abi: registryAbi, functionName: "lockedBalanceOf", args: [sponsor] }));
log.maxGasPriceOf = String(await pub.readContract({ address: REGISTRY, abi: registryAbi, functionName: "maxGasPriceOf", args: [sponsor] }));
log.supports = {};
for (const id of ["0x01ffc9a7", "0xffffffff", "0x1e0cf379"]) {
  log.supports[id] = await pub.readContract({ address: sponsor, abi: art.abi, functionName: "supportsInterface", args: [id] });
}
log.deployerSpentWei = String(before - (await pub.getBalance({ address: account.address })));
console.log(JSON.stringify({ sponsor, lockedBalanceOf: log.lockedBalanceOf, maxGasPriceOf: log.maxGasPriceOf, supports: log.supports, spent: log.deployerSpentWei }));
writeFileSync(process.argv[2] ?? "fairslotsponsor-deploy.json", JSON.stringify(log, null, 2));
