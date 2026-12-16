import { decodeEventLog, type Address, type Hex } from "viem";
import bookAbi from "./abi/FairSlotBook.json" with { type: "json" };
import tokenAbi from "./abi/FairSlotToken.json" with { type: "json" };
import type { EvidenceContext, TxEvidence } from "./evidence.js";

interface RpcLog { address: Address; topics: Hex[]; data: Hex }

export function decodeLogs(logs: RpcLog[] | undefined, context: EvidenceContext): TxEvidence["events"] {
  if (!logs) return null;
  const decoded: NonNullable<TxEvidence["events"]> = [];
  for (const log of logs) {
    try {
      if (log.address.toLowerCase() === context.book.toLowerCase()) {
        const parsed = decodeEventLog({ abi: bookAbi as never, data: log.data,
          topics: log.topics as never, strict: false } as never) as { eventName?: string; args?: unknown };
        if (parsed.eventName) decoded.push({ address: log.address, name: parsed.eventName,
          args: (parsed.args ?? {}) as Record<string, unknown> });
      } else if (log.address.toLowerCase() === context.token.toLowerCase()) {
        const parsed = decodeEventLog({ abi: tokenAbi as never, data: log.data,
          topics: log.topics as never, strict: false } as never) as { eventName?: string; args?: unknown };
        if (parsed.eventName) decoded.push({ address: log.address, name: parsed.eventName,
          args: (parsed.args ?? {}) as Record<string, unknown> });
      }
    } catch { /* Ignore unrelated logs; expected event checks report missing evidence. */ }
  }
  return decoded;
}

export function compareEvents(events: TxEvidence["events"], context: EvidenceContext): string[] {
  if (!events) return ["receipt logs unavailable"];
  const expected = context.expectedAction;
  const errors: string[] = [];
  if (expected.eventName) {
    const event = events.find((item) => item.name === expected.eventName);
    if (!event) errors.push(`missing expected ${expected.eventName} event from configured Book`);
    else {
      const args = event.args;
      if (expected.owner && String(args.owner).toLowerCase() !== expected.owner.toLowerCase())
        errors.push("event owner mismatch");
      if (expected.bookingId && String(args.bookingId).toLowerCase() !== expected.bookingId.toLowerCase())
        errors.push("event bookingId mismatch");
      if (expected.shop && String(args.shop).toLowerCase() !== expected.shop.toLowerCase())
        errors.push("event shop mismatch");
      if (expected.stars !== undefined && Number(args.stars) !== expected.stars)
        errors.push("event stars mismatch");
      if (expected.commentHash && String(args.commentHash).toLowerCase() !== expected.commentHash.toLowerCase())
        errors.push("event commentHash mismatch");
      if (expected.shopCancelled !== undefined && args.shopCancelled !== expected.shopCancelled)
        errors.push("event shopCancelled mismatch");
      if (expected.amount !== undefined) {
        const value = expected.eventName === "Settled"
          ? BigInt(String(args.shopAmount ?? -1)) + BigInt(String(args.fee ?? -1))
          : BigInt(String(args.amount ?? args.deposit ?? -1));
        if (value !== expected.amount) errors.push("event amount mismatch");
      }
    }
  }
  const transferExpected = expected.transferAmount !== undefined ||
    expected.transferFrom !== undefined || expected.transferTo !== undefined;
  if (transferExpected) {
    const transfer = events.find((item) => item.name === "Transfer");
    if (!transfer) errors.push("missing expected Transfer event from configured Token");
    else {
      if (expected.transferFrom && String(transfer.args.from).toLowerCase() !== expected.transferFrom.toLowerCase())
        errors.push("Transfer from mismatch");
      if (expected.transferTo && String(transfer.args.to).toLowerCase() !== expected.transferTo.toLowerCase())
        errors.push("Transfer to mismatch");
      if (expected.transferAmount !== undefined && BigInt(String(transfer.args.value)) !== expected.transferAmount)
        errors.push("Transfer amount mismatch");
    }
  }
  return errors;
}
