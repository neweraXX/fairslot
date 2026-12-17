import { decodeFunctionResult, encodeFunctionData, type Abi, type Address, type Hex } from "viem";

export interface VoucherRpc {
  call<T>(method: string, params: unknown[]): Promise<T>;
}

export class HttpVoucherRpc implements VoucherRpc {
  private id = 0;
  constructor(private readonly url: string) {}

  async call<T>(method: string, params: unknown[]): Promise<T> {
    const response = await fetch(this.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++this.id, method, params }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error("VoucherRpcUnavailable");
    const body = await response.json() as { result?: T; error?: { data?: unknown } };
    if (body.error) {
      const error = new Error("VoucherRpcReverted") as Error & { data?: unknown };
      error.data = body.error.data;
      throw error;
    }
    if (!Object.hasOwn(body, "result")) throw new Error("VoucherRpcMissingResult");
    return body.result as T;
  }
}

const sponsorAbi = [
  { type: "function", name: "used", stateMutability: "view",
    inputs: [{ name: "", type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "spent", stateMutability: "view",
    inputs: [{ name: "", type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "maxTxPerSender", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "maxBudgetPerSender", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "maxFeeCap", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "currentEpoch", stateMutability: "view", inputs: [], outputs: [{ type: "uint64" }] },
  { type: "function", name: "allowed", stateMutability: "view",
    inputs: [{ name: "", type: "bytes4" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "gasCap", stateMutability: "view",
    inputs: [{ name: "", type: "bytes4" }], outputs: [{ type: "uint64" }] },
  { type: "function", name: "voucherSigner", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "book", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "paused", stateMutability: "view", inputs: [], outputs: [{ type: "bool" }] },
] as const;

export async function sponsorRead(
  rpc: VoucherRpc, sponsor: Address, name: typeof sponsorAbi[number]["name"], argument?: Address | Hex,
): Promise<unknown> {
  const functionAbi = sponsorAbi.find((entry) => entry.name === name)!;
  const abi = [functionAbi] as Abi;
  const data = encodeFunctionData({ abi, functionName: name, args: argument === undefined ? [] : [argument] });
  const result = await rpc.call<Hex>("eth_call", [{ to: sponsor, data }, "latest"]);
  return decodeFunctionResult({ abi, functionName: name, data: result });
}
