import { encodeAbiParameters, encodeFunctionData, keccak256, toBytes, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { BOOK_TYPES, domainBook, type Offer } from "../sdk/typed.js";
import bookAbi from "../sdk/abi/FairSlotBook.json" with { type: "json" };
import { JsonRpcClient } from "../sdk/rpc.js";
import { DEMO_OFFER_POLICY } from "../sdk/offer-policy.js";

export interface OfferManifestRow { offer: Record<string, string | number>; shopSignature: Hex; resourceName: string }
export interface OffersConfig {
  enabled: boolean; privateKey: Hex; relayPrivateKey: Hex; book: Address; chainId: number;
  feeBps: number; cacheTtlMs: number; rpc: JsonRpcClient; nowSeconds?: () => bigint;
}
const SLOT_LEN = DEMO_OFFER_POLICY.slotSeconds;
const DEPOSIT = DEMO_OFFER_POLICY.deposit;
const RESOURCES = DEMO_OFFER_POLICY.resources;

function slotKey(shop: Address, resourceId: Hex, start: bigint): Hex {
  return keccak256(encodeAbiParameters([
    { type: "address" }, { type: "bytes32" }, { type: "uint64" },
  ], [shop, resourceId, start]));
}
function asJson(offer: Offer): Record<string, string | number> {
  return Object.fromEntries(Object.entries(offer).map(([key, value]) => [key, typeof value === "bigint" ? value.toString() : value]));
}

export class OfferService {
  private readonly account;
  private cached: OfferManifestRow[] = [];
  private cachedAt = 0;
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly config: OffersConfig) {
    if (config.privateKey.toLowerCase() === config.relayPrivateKey.toLowerCase()) throw new Error("ShopKeyMustDifferFromRelayKey");
    if (config.chainId !== 688689) throw new Error("OffersRequireAtlanticChain");
    if (/^0x0{40}$/i.test(config.book)) throw new Error("OffersRequireConfiguredBookAddress");
    if (!Number.isInteger(config.feeBps) || config.feeBps < 0 || config.feeBps > 500) throw new Error("OfferFeeBpsOutOfRange");
    if (!Number.isFinite(config.cacheTtlMs) || config.cacheTtlMs <= 0) throw new Error("InvalidOffersCacheTtl");
    this.account = privateKeyToAccount(config.privateKey);
  }

  start(refreshEveryMs = 60_000): void {
    if (!this.config.enabled || this.timer) return;
    void this.refresh().catch(() => undefined);
    this.timer = setInterval(() => { void this.refresh().catch(() => undefined); }, refreshEveryMs);
    this.timer.unref();
  }
  stop(): void { if (this.timer) clearInterval(this.timer); this.timer = undefined; }

  async getManifest(): Promise<{ offers: OfferManifestRow[]; generatedAt: number }> {
    if (!this.config.enabled) return { offers: [], generatedAt: this.cachedAt };
    if (!this.cachedAt || Date.now() - this.cachedAt > this.config.cacheTtlMs) await this.refresh();
    return { offers: this.cached, generatedAt: this.cachedAt };
  }

  async refresh(): Promise<void> {
    if (!this.config.enabled) { this.cached = []; return; }
    const now = this.config.nowSeconds?.() ?? BigInt(Math.floor(Date.now() / 1000));
    const block = await this.config.rpc.call<{ timestamp: Hex }>("eth_getBlockByNumber", ["latest", false]);
    const blockTimestamp = BigInt(block.timestamp);
    const first = ((now + 3600n + SLOT_LEN - 1n) / SLOT_LEN) * SLOT_LEN;
    const last = now + 6n * 3600n;
    const next: OfferManifestRow[] = [];
    for (const resourceName of RESOURCES) {
      const resourceId = keccak256(toBytes(resourceName));
      for (let start = first; start <= last; start += SLOT_LEN) {
        const cancelBy = start - 20n * 60n;
        const expiry = cancelBy - 15n * 60n;
        if (expiry <= blockTimestamp) continue;
        const offer: Offer = {
          shop: this.account.address, resourceId, start, end: start + SLOT_LEN,
          deposit: DEPOSIT, cancelBy, feeBps: this.config.feeBps,
          offerId: BigInt(keccak256(encodeAbiParameters([{ type: "address" }, { type: "bytes32" }, { type: "uint64" }], [this.account.address, resourceId, start]))),
          expiry,
        };
        const data = encodeFunctionData({ abi: bookAbi as never, functionName: "slotState", args: [slotKey(offer.shop, resourceId, start)] } as never);
        const rawState = await this.config.rpc.call<Hex>("eth_call", [{ to: this.config.book, data }, "latest"]);
        if (BigInt(rawState) !== 0n) continue;
        const shopSignature = await this.account.signTypedData({
          domain: domainBook(this.config.chainId, this.config.book),
          types: { Offer: BOOK_TYPES.Offer }, primaryType: "Offer", message: offer,
        } as never);
        next.push({ offer: asJson(offer), shopSignature, resourceName });
      }
    }
    this.cached = next;
    this.cachedAt = Date.now();
  }
}
