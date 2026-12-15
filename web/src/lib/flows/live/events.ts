import { decodeEventLog, type Abi, type Address, type Hex } from "viem";
import bookAbi from "@sdk/abi/FairSlotBook.json" with { type: "json" };
import { rpc } from "../../chain";
import type { FlowReceipt } from "../types";

export async function readDecodedEvents(hash: Hex): Promise<FlowReceipt | null> {
  if (import.meta.env.DEV && import.meta.env.VITE_MOCK === "1") {
    const mock = await import("../../../mock/fakeChain");
    if (mock.fakeChain.faults.timeoutReceipt) return null;
  }
  const receipt = await waitForReceipt(hash);
  if (!receipt) return null;
  return {
    status: BigInt(receipt.status) === 1n ? "success" : "reverted",
    blockNumber: BigInt(receipt.blockNumber),
    events: decodeBookEvents(receipt.logs ?? []),
  };
}

async function waitForReceipt(hash: Hex) {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    const receipt = await rpc.call<{
      status: Hex;
      blockNumber: Hex;
      logs?: Array<{ address: Address; topics: Hex[]; data: Hex }>;
    } | null>("eth_getTransactionReceipt", [hash]);
    if (receipt) return receipt;
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  return null;
}

function decodeBookEvents(
  logs: Array<{ address: Address; topics: Hex[]; data: Hex }>,
) {
  return logs.flatMap((log) => {
    try {
      const decoded = decodeEventLog({
        abi: bookAbi as Abi,
        data: log.data,
        topics: log.topics as [Hex, ...Hex[]],
        strict: false,
      });
      if (!decoded.eventName) return [];
      return [{
        name: decoded.eventName,
        address: log.address,
        args: decoded.args as unknown as Record<string, unknown>,
      }];
    } catch {
      return [];
    }
  });
}
