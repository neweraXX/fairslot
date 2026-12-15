import type { FlowState } from "./types";

export function classifyFlowError(error: unknown): FlowState {
  const message = errorMessage(error);
  const failures: Array<[RegExp, NonNullable<FlowState["reason"]>]> = [
    [/4001|UserRejected/, "UserRejected"],
    [/4100|Unauthorized/, "Unauthorized"],
    [/4902|ChainNotAdded/, "ChainNotAdded"],
    [/429|503|RelayBusy/, "RelayBusy"],
    [/PreflightBlocked/, "PreflightBlocked"],
    [/SPONSOR_DECLINED/, "SPONSOR_DECLINED"],
    [/APPROVED_APP_REVERT/, "APPROVED_APP_REVERT"],
    [/TIMEOUT|ReceiptTimeout/, "TIMEOUT"],
    [/OfferExpired/, "OfferExpired"],
    [/SlotTaken/, "SlotTaken"],
    [/AccountChanged/, "AccountChanged"],
  ];
  const match = failures.find(([pattern]) => pattern.test(message));
  return { step: "failed", reason: match?.[1] ?? "UNKNOWN", message };
}

function errorMessage(error: unknown): string {
  if (!(error instanceof Error)) return String(error ?? "UNKNOWN");
  const details = [error.message];
  const candidate = error as Error & { code?: number | string; shortMessage?: string };
  if (candidate.code !== undefined) details.push(String(candidate.code));
  if (candidate.shortMessage) details.push(candidate.shortMessage);
  if (error.cause instanceof Error) details.push(errorMessage(error.cause));
  return details.join(" ");
}
