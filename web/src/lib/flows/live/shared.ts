import type { Hex } from "viem";
import { config } from "../../../config";
import { rpc } from "../../chain";

export const zeroBytes32 = `0x${"00".repeat(32)}` as Hex;
export const transactionOptions = {
  rpc,
  chainId: config.chainId,
  gasPriceCap: 30_000_000_000n,
  sponsorGasLimitCap: 10_000_000n,
  waitForReceipt: false,
};

export function splitSignature(signature: Hex) {
  const bytes = signature.slice(2);
  let v = Number.parseInt(bytes.slice(128, 130), 16);
  if (v < 27) v += 27;
  return {
    v,
    r: `0x${bytes.slice(0, 64)}` as Hex,
    s: `0x${bytes.slice(64, 128)}` as Hex,
  };
}

export function randomNonce(): bigint {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const values = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0"));
  return BigInt(`0x${values.join("")}`);
}
