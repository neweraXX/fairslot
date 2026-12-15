import { config } from "../../config";
import type { Hex } from "viem";
import { FakeChainReceipts } from "./handlers/receipts";
import { hex } from "./state";

export class FakeChainDispatch extends FakeChainReceipts {
  async fetch(_input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const body = JSON.parse(String(init?.body)) as {
      id: number;
      method: string;
      params?: unknown[];
    };
    try {
      const result = await this.handle(body.method, body.params ?? []);
      return this.result(body.id, result);
    } catch (error) {
      return this.errorResult(
        body.id,
        -32000,
        error instanceof Error ? error.message : "MockError",
      );
    }
  }

  private async handle(method: string, params: unknown[]): Promise<unknown> {
    const handlers: Record<string, () => unknown> = {
      eth_chainId: () => hex(BigInt(config.chainId)),
      eth_blockNumber: () => hex(this.blockNumber),
      eth_gasPrice: () => hex(2_000_000_000n),
      eth_getBlockByNumber: () => this.getBlock(params),
      eth_getBalance: () => hex(this.balance(String(params[0]), params[1])),
      eth_getTransactionCount: () => hex(this.nonce(String(params[0]), params[1])),
      eth_getCode: () => this.code(String(params[0])),
      eth_call: () => this.call(params[0] as Record<string, unknown>, params[1]),
      eth_estimateGas: () => hex(75_000n),
      eth_sendRawTransaction: () => this.send(params[0] as Hex),
      eth_getTransactionByHash: () => this.transaction(String(params[0])),
      eth_getTransactionReceipt: () => this.receipt(String(params[0])),
      eth_getLogs: () => this.logs(params[0] as Record<string, unknown>),
    };
    const handler = handlers[method];
    if (!handler) throw new Error(`UnsupportedFakeRpc:${method}`);
    return handler();
  }

  private result(id: number, result: unknown): Response {
    return new Response(JSON.stringify({ jsonrpc: "2.0", id, result }), {
      status: 200,
    });
  }

  private errorResult(id: number, code: number, message: string): Response {
    return new Response(
      JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } }),
    );
  }
}
