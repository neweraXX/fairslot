// S2 live smoke for FairSlotVoucherSponsor on Atlantic. Modes:
//   prep    owner: optionally fund the vault (FUND_PROS) and set the vault max gas price (1 gwei)
//   check   eth_call willPay with a valid and a wrong voucher (no transaction, no funds needed)
//   accept  new key K sends a 0x53 whose body reverts in Book; a valid voucher means the sponsor pays
//   reject  new key K sends a 0x53 with a wrong voucher; the sponsor declines, K pays. By default K holds 1 wei; set
//           REJECT_FUND_WEI (e.g. 400000000000000) to give K enough to cover gasLimit x maxFeePerGas so the full fee is observable
// Keys come from the environment (PRIVATE_KEY_DEPLOYER, VOUCHER_SIGNER_KEY); nothing secret is printed.
import { writeFileSync } from "node:fs";
import {
  createPublicClient, createWalletClient, defineChain, encodeFunctionData, http, keccak256, parseEther,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { sign53, serialize53Signed } from "../dist/sdk/tx53.js";
import { readFileSync } from "node:fs";

const mode = process.argv[2];
const RPC = process.env.RPC_URL ?? "https://atlantic.dplabs-internal.com";
const SPONSOR = process.env.SPONSOR ?? "0x8971c1e3fe62b68c54928eff8f89d81b37f462e3";
const BOOK = "0x19f36BcE7eD1837922262F54fcb704EE8aCb826c";
const REGISTRY = "0x6971878d08a820dcd2ac83a879752788ade4f6c5";
const GWEI = 1_000_000_000n;
const GAS_LIMIT = BigInt(process.env.GAS_LIMIT ?? "300000");
const chain = defineChain({ id: 688689, name: "Pharos Atlantic",
  nativeCurrency: { name: "PROS", symbol: "PROS", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const clean = (v, n) => { if (!v) throw new Error(`${n} is not set`); const t = v.trim(); return t.startsWith("0x") ? t : `0x${t}`; };
const pub = createPublicClient({ chain, transport: http() });
const art = JSON.parse(readFileSync("out/FairSlotVoucherSponsor.sol/FairSlotVoucherSponsor.json", "utf8"));
const registryAbi = [
  { type: "function", name: "lockedBalanceOf", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "maxGasPriceOf", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] },
];
const cancelAbi = [{ type: "function", name: "cancel", stateMutability: "nonpayable", outputs: [], inputs: [
  { name: "a", type: "tuple", components: [
    { name: "bookingId", type: "bytes32" }, { name: "action", type: "uint8" }, { name: "stars", type: "uint8" },
    { name: "commentHash", type: "bytes32" }, { name: "executor", type: "address" },
    { name: "nonce", type: "uint256" }, { name: "deadline", type: "uint64" }] },
  { name: "sig", type: "bytes" }] }];
const out = { mode, startedAt: new Date().toISOString(), sponsor: SPONSOR };
const read = (functionName, args = []) => pub.readContract({ address: SPONSOR, abi: art.abi, functionName, args });
const vault = async () => ({
  locked: String(await pub.readContract({ address: REGISTRY, abi: registryAbi, functionName: "lockedBalanceOf", args: [SPONSOR] })),
  maxGasPrice: String(await pub.readContract({ address: REGISTRY, abi: registryAbi, functionName: "maxGasPriceOf", args: [SPONSOR] })),
});

// A harmless Book call that always reverts (booking id 1 does not exist): proves sponsorship without a booking.
function dummyCancel(k) {
  const data = encodeFunctionData({ abi: cancelAbi, functionName: "cancel", args: [{
    bookingId: `0x${"00".repeat(31)}01`, action: 1, stars: 0, commentHash: `0x${"00".repeat(32)}`,
    executor: k, nonce: 1n, deadline: 4_000_000_000n }, `0x${"00".repeat(65)}`] });
  return { data, selector: data.slice(0, 10) };
}
async function voucherSig(signerKey, tx, k) {
  return privateKeyToAccount(signerKey).signTypedData({
    domain: { name: "FairSlotSponsor", version: "1", chainId: 688689, verifyingContract: SPONSOR },
    types: { Voucher: [
      { name: "sender", type: "address" }, { name: "txNonce", type: "uint64" }, { name: "gasLimit", type: "uint64" },
      { name: "maxFeePerGas", type: "uint256" }, { name: "to", type: "address" }, { name: "dataHash", type: "bytes32" },
      { name: "epoch", type: "uint64" }] },
    primaryType: "Voucher",
    message: { sender: k, txNonce: tx.nonce, gasLimit: tx.gasLimit, maxFeePerGas: tx.maxFeePerGas, to: BOOK,
      dataHash: keccak256(tx.data), epoch: await read("currentEpoch") },
  });
}
async function willPay(k, tx, payerData) {
  const ctx = { chainId: 688689n, sender: k, nonce: tx.nonce, gasLimit: tx.gasLimit, maxFeePerGas: tx.maxFeePerGas,
    maxPriorityFeePerGas: 0n, calls: [{ to: BOOK, value: 0n, data: tx.data }], payerData };
  const data = encodeFunctionData({ abi: art.abi, functionName: "willPay", args: [ctx] });
  try { const r = await pub.call({ account: k, to: SPONSOR, data }); return r.data; }
  catch (error) { return `error: ${String(error.shortMessage ?? error.message).slice(0, 160)}`; }
}
const TRUE32 = `0x${"00".repeat(31)}01`;
const sendRaw = async (raw) => pub.request({ method: "eth_sendRawTransaction", params: [raw] });
async function receipt(hash) {
  for (let i = 0; i < 40; i += 1) {
    const r = await pub.request({ method: "eth_getTransactionReceipt", params: [hash] });
    if (r) return r;
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  return null;
}
async function newKey(deployer, value = 1n) {
  const key = generatePrivateKey(); const account = privateKeyToAccount(key);
  const hash = await deployer.sendTransaction({ to: account.address, value, gas: 21000n,
    maxFeePerGas: 2n * GWEI, maxPriorityFeePerGas: 0n });
  await pub.waitForTransactionReceipt({ hash });
  return { account, activationHash: hash };
}
function buildTx(k, data) {
  return { chainId: 688689n, nonce: 0n, maxPriorityFeePerGas: 0n, maxFeePerGas: GWEI, gasLimit: GAS_LIMIT,
    to: BOOK, value: 0n, data, accessList: [], payer: SPONSOR, payerData: "0x" };
}

if (mode === "prep") {
  const deployer = createWalletClient({ account: privateKeyToAccount(clean(process.env.PRIVATE_KEY_DEPLOYER, "PRIVATE_KEY_DEPLOYER")), chain, transport: http() });
  const fee = { maxFeePerGas: 2n * GWEI, maxPriorityFeePerGas: 0n };
  const fund = process.env.FUND_PROS ? parseEther(process.env.FUND_PROS) : 0n;
  if (fund > 0n) {
    const h = await deployer.writeContract({ address: SPONSOR, abi: art.abi, functionName: "fundVault", value: fund, ...fee });
    await pub.waitForTransactionReceipt({ hash: h }); out.fundTx = h;
  }
  const h2 = await deployer.writeContract({ address: SPONSOR, abi: art.abi, functionName: "setVaultMaxGasPrice", args: [GWEI], ...fee });
  await pub.waitForTransactionReceipt({ hash: h2 }); out.setPriceTx = h2;
  out.vault = await vault(); out.maxFeeCap = String(await read("maxFeeCap"));
} else {
  const signerKey = clean(process.env.VOUCHER_SIGNER_KEY, "VOUCHER_SIGNER_KEY");
  const k = privateKeyToAccount(generatePrivateKey());
  if (mode === "check") {
    const { data } = dummyCancel(k.address); const tx = buildTx(k.address, data);
    const good = await voucherSig(signerKey, tx, k.address);
    const wrong = await voucherSig(generatePrivateKey(), tx, k.address);
    out.vault = await vault();
    out.validVoucher = await willPay(k.address, tx, good); out.validVoucherIsTrue = out.validVoucher === TRUE32;
    out.wrongSigner = await willPay(k.address, tx, wrong);
    out.noPayerData = await willPay(k.address, tx, "0x");
  } else if (mode === "accept" || mode === "reject") {
    const deployer = createWalletClient({ account: privateKeyToAccount(clean(process.env.PRIVATE_KEY_DEPLOYER, "PRIVATE_KEY_DEPLOYER")), chain, transport: http() });
    const { account, activationHash } = await newKey(deployer, mode === "reject" ? BigInt(process.env.REJECT_FUND_WEI ?? "1") : 1n);
    out.nominalFeeWei = String(GAS_LIMIT * GWEI); out.k = account.address; out.activationHash = activationHash;
    const { data } = dummyCancel(account.address); const tx = buildTx(account.address, data);
    tx.payerData = mode === "accept" ? await voucherSig(signerKey, tx, account.address) : await voucherSig(generatePrivateKey(), tx, account.address);
    out.willPayPreflight = await willPay(account.address, tx, tx.payerData);
    out.vaultBefore = await vault(); out.kBalanceBefore = String(await pub.getBalance({ address: account.address }));
    out.kNonceBefore = Number(await pub.getTransactionCount({ address: account.address }));
    out.usedBefore = String(await read("used", [account.address]));
    const signed = await sign53(tx, account);
    const hash = await sendRaw(serialize53Signed(signed)); out.hash = hash;
    const r = await receipt(hash);
    out.receipt = r && { status: r.status, gasUsed: r.gasUsed, block: r.blockNumber, type: r.type };
    out.kBalanceAfter = String(await pub.getBalance({ address: account.address }));
    out.kNonceAfter = Number(await pub.getTransactionCount({ address: account.address }));
    out.kBalanceDeltaWei = String(BigInt(out.kBalanceBefore) - BigInt(out.kBalanceAfter));
    if (r) out.expectedFeeWei = String(BigInt(r.gasUsed) * BigInt(r.effectiveGasPrice));
    out.vaultAfter = await vault(); out.usedAfter = String(await read("used", [account.address]));
    out.spentAfter = String(await read("spent", [account.address]));
  } else throw new Error("mode must be prep, check, accept or reject");
}
const file = process.argv[3] ?? `s2-${mode}.json`;
writeFileSync(file, JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, (_, v) => (typeof v === "bigint" ? String(v) : v), 2));
