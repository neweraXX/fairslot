import { createPublicClient, custom, type Abi, type Address, type Hex } from "viem";
import { JsonRpcClient } from "@sdk/rpc";
import bookAbi from "@sdk/abi/FairSlotBook.json" with { type: "json" };
import tokenAbi from "@sdk/abi/FairSlotToken.json" with { type: "json" };
import { config } from "../config";

const mockModule =
  import.meta.env.DEV && import.meta.env.VITE_MOCK === "1"
    ? await import("../mock/fakeChain")
    : null;
const fakeFetch = mockModule?.fakeChain.fetch.bind(mockModule.fakeChain);

export const rpc = fakeFetch
  ? new JsonRpcClient(config.rpcUrl, 10_000, 2, fakeFetch)
  : new JsonRpcClient(config.rpcUrl, 10_000, 2, (...args) => fetch(...args));
export const publicClient = createPublicClient({
  transport: custom({
    request: ({ method, params }) => rpc.call(method, params ?? []),
  }),
});
export async function latestBlock() {
  return publicClient.getBlock({ blockTag: "latest" });
}
export async function slotState(slotKey: Hex) {
  return publicClient.readContract({
    address: config.book,
    abi: bookAbi,
    functionName: "slotState",
    args: [slotKey],
  });
}
const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11" as const;
/** Reads many slots with one eth_call (Multicall3), so the shop page does not trip the RPC rate limit. */
export async function slotStates(slotKeys: Hex[]): Promise<number[]> {
  if (slotKeys.length === 0) return [];
  try {
    const states = await publicClient.multicall({
      multicallAddress: MULTICALL3,
      allowFailure: false,
      contracts: slotKeys.map((slotKey) => ({
        address: config.book, abi: bookAbi as Abi, functionName: "slotState", args: [slotKey],
      })),
    });
    return states.map((state) => Number(state as number | bigint));
  } catch {
    // Multicall3 unavailable: read one by one (slower, same answers).
    return Promise.all(slotKeys.map(async (key) => Number(await slotState(key))));
  }
}
export async function bookingById(id: Hex) {
  return publicClient.readContract({
    address: config.book,
    abi: bookAbi,
    functionName: "bookings",
    args: [id],
  });
}
export async function balanceOf(owner: Address) {
  return publicClient.readContract({
    address: config.token,
    abi: tokenAbi,
    functionName: "balanceOf",
    args: [owner],
  });
}
export async function usedNonce(owner: Address, nonce: bigint) {
  return publicClient.readContract({
    address: config.book,
    abi: bookAbi,
    functionName: "usedNonce",
    args: [owner, nonce],
  });
}
export async function tokenNonce(owner: Address) {
  return publicClient.readContract({
    address: config.token,
    abi: tokenAbi,
    functionName: "nonces",
    args: [owner],
  });
}
export async function prosBalance(owner: Address) {
  return publicClient.getBalance({ address: owner });
}
export async function getLogs(
  fromBlock: bigint,
  toBlock: bigint,
  address: Address = config.book,
) {
  const all = [];
  for (let start = fromBlock; start <= toBlock; start += 1000n) {
    const end = start + 999n < toBlock ? start + 999n : toBlock;
    all.push(
      ...(await publicClient.getLogs({
        address,
        fromBlock: start,
        toBlock: end,
      })),
    );
  }
  return all;
}
