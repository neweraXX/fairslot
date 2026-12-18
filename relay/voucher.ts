import {
  decodeErrorResult, isAddress, keccak256, toFunctionSelector,
  type Abi, type AbiFunction, type Address, type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import bookAbiJson from "../sdk/abi/FairSlotBook.json" with { type: "json" };
import type { RelayEngine } from "./engine.js";
import { sponsorRead, type VoucherRpc } from "./voucher-rpc.js";

const uint64Max = (1n << 64n) - 1n;
const bookAbi = bookAbiJson as Abi;
const selectors = new Set(bookAbi.filter((item): item is AbiFunction =>
  item.type === "function" && ["book", "cancel", "rate"].includes(item.name),
).map(toFunctionSelector));
const errors = bookAbi.filter((item) => item.type === "error");
const voucherTypes = { Voucher: [
  { name: "sender", type: "address" }, { name: "txNonce", type: "uint64" },
  { name: "gasLimit", type: "uint64" }, { name: "maxFeePerGas", type: "uint256" },
  { name: "to", type: "address" }, { name: "dataHash", type: "bytes32" },
  { name: "epoch", type: "uint64" },
] } as const;

export class VoucherFailure extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}

export interface VoucherInput { k: Address; txNonce: bigint; to: Address; data: Hex }
export interface VoucherResult { sig: Hex; gasLimit: string; maxFeePerGas: string; epoch: string; sponsor: Address }
export interface VoucherConfig {
  sponsor: Address; book: Address; signerKey: Hex; chainId: number;
  dailyBudgetWei: bigint; maxFeeWei: bigint; now?: () => number;
}

export function parseVoucherInput(body: Record<string, unknown>): VoucherInput {
  if (!body || typeof body !== "object" ||
      Object.keys(body).sort().join(",") !== "data,k,to,txNonce") {
    throw new VoucherFailure(400, "INVALID_VOUCHER");
  }
  if (typeof body.k !== "string" || !isAddress(body.k) ||
      typeof body.to !== "string" || !isAddress(body.to) ||
      typeof body.data !== "string" || !/^0x(?:[0-9a-fA-F]{2}){4,16384}$/.test(body.data)) {
    throw new VoucherFailure(400, "INVALID_VOUCHER");
  }
  const raw = body.txNonce;
  const validNumber = typeof raw === "number" && Number.isSafeInteger(raw) && raw >= 0;
  const validString = typeof raw === "string" && /^(?:0|[1-9][0-9]*|0x[0-9a-fA-F]+)$/.test(raw);
  if (!validNumber && !validString) {
    throw new VoucherFailure(400, "INVALID_VOUCHER");
  }
  const txNonce = BigInt(raw as string | number);
  if (txNonce > uint64Max) throw new VoucherFailure(400, "INVALID_VOUCHER");
  return { k: body.k, txNonce, to: body.to, data: body.data as Hex };
}

function revertName(error: unknown): string | undefined {
  if (!(error instanceof Error) || !("data" in error)) return undefined;
  const raw = (error as Error & { data?: unknown }).data;
  const data = typeof raw === "string" ? raw :
    raw && typeof raw === "object" && "data" in raw ? (raw as { data: unknown }).data : undefined;
  if (typeof data !== "string" || !/^0x[0-9a-fA-F]+$/.test(data)) return undefined;
  try { return decodeErrorResult({ abi: errors, data: data as Hex }).errorName; }
  catch { return undefined; }
}

export class VoucherService {
  private queue: Promise<void> = Promise.resolve();
  private day = -1;
  private reserved = 0n;
  private readonly issued = new Map<string, { dataHash: Hex; result: VoucherResult }>();
  private readonly account;
  private readonly now: () => number;

  constructor(private readonly engine: RelayEngine, private readonly rpc: VoucherRpc,
    private readonly config: VoucherConfig) {
    this.account = privateKeyToAccount(config.signerKey);
    this.now = config.now ?? Date.now;
  }

  get sponsor(): Address { return this.config.sponsor; }

  issue(input: VoucherInput): Promise<VoucherResult | { denied: string }> {
    const result = this.queue.then(() => this.issueLocked(input));
    this.queue = result.then(() => {}, () => {});
    return result;
  }

  private async issueLocked(input: VoucherInput): Promise<VoucherResult | { denied: string }> {
    const { sponsor, book, chainId, maxFeeWei, dailyBudgetWei } = this.config;
    if (!this.engine.hasActivationRecord(input.k)) throw new VoucherFailure(403, "NOT_ACTIVATED");
    if (input.to.toLowerCase() !== book.toLowerCase()) throw new VoucherFailure(400, "INVALID_TO");
    const selector = input.data.slice(0, 10) as Hex;
    if (!selectors.has(selector.toLowerCase() as Hex)) throw new VoucherFailure(400, "INVALID_SELECTOR");
    const day = Math.floor(this.now() / 86_400_000);
    if (day !== this.day) { this.day = day; this.reserved = 0n; }
    const cacheKey = `${input.k.toLowerCase()}:${input.txNonce}`;
    const dataHash = keccak256(input.data);
    const cached = this.issued.get(cacheKey);
    if (cached) {
      if (cached.dataHash !== dataHash) throw new VoucherFailure(409, "NONCE_CONFLICT");
      return cached.result;
    }
    // Only the sender's next nonce gets a voucher: stops one activated key from reserving the daily budget
    // with vouchers for future nonces it never broadcasts.
    const pending = BigInt(await this.rpc.call<Hex>("eth_getTransactionCount", [input.k, "pending"]));
    if (input.txNonce !== pending) throw new VoucherFailure(409, "NONCE_MISMATCH");
    const { cap, spent, budgetMax, epoch } = await this.readSponsorState(input.k, selector);
    const simulation = await this.simulateBook(input, BigInt(cap));
    if ("denied" in simulation) return simulation;
    const gasLimit = simulation.gasLimit;
    const cost = gasLimit * maxFeeWei;
    if (cost > budgetMax - spent) throw new VoucherFailure(429, "KEY_LIMIT");
    if (cost > dailyBudgetWei - this.reserved) throw new VoucherFailure(429, "DAILY_BUDGET");
    if (this.issued.size >= 100_000) throw new VoucherFailure(503, "VOUCHER_CACHE_FULL");
    const sig = await this.account.signTypedData({
      domain: { name: "FairSlotSponsor", version: "1", chainId, verifyingContract: sponsor },
      types: voucherTypes, primaryType: "Voucher",
      message: { sender: input.k, txNonce: input.txNonce, gasLimit, maxFeePerGas: maxFeeWei,
        to: book, dataHash, epoch },
    });
    const result = { sig, gasLimit: String(gasLimit), maxFeePerGas: String(maxFeeWei),
      epoch: String(epoch), sponsor };
    this.reserved += cost;
    this.issued.set(cacheKey, { dataHash, result });
    return result;
  }

  private async readSponsorState(k: Address, selector: Hex): Promise<{
    cap: bigint; spent: bigint; budgetMax: bigint; epoch: bigint;
  }> {
    const { sponsor, book, maxFeeWei } = this.config;
    const [allowed, cap, used, spent, txMax, budgetMax, feeCap, epoch, signer, sponsorBook, paused] =
      await Promise.all([
      sponsorRead(this.rpc, sponsor, "allowed", selector), sponsorRead(this.rpc, sponsor, "gasCap", selector),
      sponsorRead(this.rpc, sponsor, "used", k), sponsorRead(this.rpc, sponsor, "spent", k),
      sponsorRead(this.rpc, sponsor, "maxTxPerSender"), sponsorRead(this.rpc, sponsor, "maxBudgetPerSender"),
      sponsorRead(this.rpc, sponsor, "maxFeeCap"), sponsorRead(this.rpc, sponsor, "currentEpoch"),
      sponsorRead(this.rpc, sponsor, "voucherSigner"), sponsorRead(this.rpc, sponsor, "book"),
      sponsorRead(this.rpc, sponsor, "paused"),
    ]);
    if (!allowed) throw new VoucherFailure(400, "INVALID_SELECTOR");
    if (paused || !cap) throw new VoucherFailure(503, "SPONSOR_UNAVAILABLE");
    if (String(sponsorBook).toLowerCase() !== book.toLowerCase() ||
        String(signer).toLowerCase() !== this.account.address.toLowerCase() || maxFeeWei > BigInt(feeCap as bigint)) {
      throw new VoucherFailure(503, "SPONSOR_CONFIG_MISMATCH");
    }
    if (BigInt(used as bigint) >= BigInt(txMax as bigint) || BigInt(spent as bigint) >= BigInt(budgetMax as bigint)) {
      throw new VoucherFailure(429, "KEY_LIMIT");
    }
    return { cap: BigInt(cap as bigint), spent: BigInt(spent as bigint),
      budgetMax: BigInt(budgetMax as bigint), epoch: BigInt(epoch as bigint) };
  }

  private async simulateBook(input: VoucherInput, gasCap: bigint): Promise<{ gasLimit: bigint } | { denied: string }> {
    const call = { from: input.k, to: this.config.book, data: input.data };
    try { await this.rpc.call<Hex>("eth_call", [call, "latest"]); }
    catch (error) {
      const denied = revertName(error);
      if (denied) return { denied };
      throw new VoucherFailure(503, "SIMULATION_UNAVAILABLE");
    }
    let estimate: bigint;
    try { estimate = BigInt(await this.rpc.call<Hex>("eth_estimateGas", [call])); }
    catch { throw new VoucherFailure(503, "ESTIMATE_UNAVAILABLE"); }
    if (estimate > gasCap) return { denied: "GAS_ABOVE_CAP" };
    const padded = (estimate + 121_000n + 16n * BigInt((input.data.length - 2) / 2)) * 5n;
    const gasLimit = (padded + 3n) / 4n < gasCap ? (padded + 3n) / 4n : gasCap;
    if (gasLimit === 0n || gasLimit > uint64Max) return { denied: "GAS_ABOVE_CAP" };
    return { gasLimit };
  }
}
