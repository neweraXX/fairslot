import type { FlowState } from "./types";

export function classifyFlowError(error: unknown): FlowState {
  const message = errorMessage(error);
  const failures: Array<[RegExp, NonNullable<FlowState["reason"]>]> = [
    [/\b4001\b|UserRejected/, "UserRejected"],
    [/\b4100\b|Unauthorized/, "Unauthorized"],
    [/\b4902\b|ChainNotAdded/, "ChainNotAdded"],
    [/\b(?:429|503)\b|RelayBusy/, "RelayBusy"],
    [/PreflightBlocked/, "PreflightBlocked"],
    [/SPONSOR_DECLINED/, "SPONSOR_DECLINED"],
    [/APPROVED_APP_REVERT/, "APPROVED_APP_REVERT"],
    [/TIMEOUT|ReceiptTimeout/, "TIMEOUT"],
    [/OfferExpired/, "OfferExpired"],
    [/SlotTaken/, "SlotTaken"],
    [/AccountChanged/, "AccountChanged"],
    [/RatingNotAllowed/, "RatingNotAllowed"],
    [/AlreadyRated/, "AlreadyRated"],
    [/CommentTooLong/, "CommentTooLong"],
  ];
  const match = failures.find(([pattern]) => pattern.test(message));
  // A failure after broadcast carries the transaction hash ("CODE:0x...") so the UI can show and re-check it.
  const hash = /0x[0-9a-fA-F]{64}/.exec(message)?.[0] as `0x${string}` | undefined;
  return { step: "failed", reason: match?.[1] ?? "UNKNOWN", message, ...(hash ? { hash } : {}) };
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
