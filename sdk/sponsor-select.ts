import { decodeFunctionResult, encodeFunctionData, type Address, type Hex } from "viem";
import { JsonRpcClient } from "./rpc.js";

const registryAbi = [
  { type: "function", name: "lockedBalanceOf", stateMutability: "view",
    inputs: [{ name: "payer", type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "maxGasPriceOf", stateMutability: "view",
    inputs: [{ name: "payer", type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "withdrawalOf", stateMutability: "view",
    inputs: [{ name: "payer", type: "address" }],
    outputs: [{ type: "uint256" }, { type: "uint256" }] },
] as const;

export const DEFAULT_MIN_HEADROOM_WEI = 20_000_000_000_000_000n;
export const SPONSOR_WATER_GAS = 1000n * 20_000_000n;

export interface SponsorChoice {
  sponsor: Address;
  kind: "voucher" | "targeted";
  reason?: string;
  maxGasPrice?: bigint;
}

export interface SponsorSelectInput {
  rpc: Pick<JsonRpcClient, "call">;
  registry: Address;
  targetedSponsor: Address;
  voucherSponsor?: Address | undefined;
  minHeadroomWei?: bigint | undefined;
  action?: "book" | "cancel" | "rate" | "claim" | "activate" | undefined;
}

const cache = new WeakMap<object, Map<string, { at: number; result: SponsorChoice }>>();

export async function chooseSponsor(input: SponsorSelectInput): Promise<SponsorChoice> {
  const fallback: SponsorChoice = {
    sponsor: input.targetedSponsor, kind: "targeted", reason: "sponsor không khả dụng",
  };
  if (!input.voucherSponsor || input.action === "claim" || input.action === "activate") return fallback;
  const min = input.minHeadroomWei ?? DEFAULT_MIN_HEADROOM_WEI;
  if (min < 0n) return fallback;
  const key = `${input.registry}:${input.voucherSponsor}:${min}`.toLowerCase();
  let entries = cache.get(input.rpc);
  if (!entries) { entries = new Map(); cache.set(input.rpc, entries); }
  const cached = entries.get(key);
  if (cached && Date.now() - cached.at < 30_000) return cached.result;
  try {
    const read = async (name: "lockedBalanceOf" | "maxGasPriceOf" | "withdrawalOf") => {
      const data = encodeFunctionData({ abi: registryAbi, functionName: name, args: [input.voucherSponsor!] });
      return input.rpc.call<Hex>("eth_call", [{ to: input.registry, data }, "latest"]);
    };
    const [balanceRaw, priceRaw, withdrawalRaw, block] = await Promise.all([
      read("lockedBalanceOf"), read("maxGasPriceOf"), read("withdrawalOf"),
      input.rpc.call<{ baseFeePerGas?: Hex }>("eth_getBlockByNumber", ["latest", false]),
    ]);
    const balance = decodeFunctionResult({ abi: registryAbi, functionName: "lockedBalanceOf", data: balanceRaw });
    const price = decodeFunctionResult({ abi: registryAbi, functionName: "maxGasPriceOf", data: priceRaw });
    const withdrawal = decodeFunctionResult({ abi: registryAbi, functionName: "withdrawalOf", data: withdrawalRaw });
    const baseFee = block.baseFeePerGas === undefined ? null : BigInt(block.baseFeePerGas);
    const result: SponsorChoice = price > 0n && baseFee !== null && baseFee <= price &&
      withdrawal[0] === 0n && balance >= SPONSOR_WATER_GAS * price + min
      ? { sponsor: input.voucherSponsor, kind: "voucher", maxGasPrice: price }
      : fallback;
    entries.set(key, { at: Date.now(), result });
    return result;
  } catch {
    entries.set(key, { at: Date.now(), result: fallback });
    return fallback;
  }
}

