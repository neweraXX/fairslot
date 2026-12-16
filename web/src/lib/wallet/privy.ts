import type { WalletConnection } from "./types";

export interface PrivyBridge {
  login(): Promise<WalletConnection>;
  logout(): Promise<void>;
}

// Keep the SDK and its React provider out of the initial route.
export function loadPrivy() {
  return import("./privy-runtime");
}

function errorText(error: unknown): string {
  if (error && typeof error === "object") {
    const detail = error as { code?: unknown; message?: unknown };
    return `${detail.code ?? ""} ${detail.message ?? ""}`;
  }
  return String(error);
}

export function isOriginError(error: unknown): boolean {
  const value = errorText(error);
  return /origin|domain|url|site/i.test(value)
    && /allow|authoriz|whitelist|invalid|forbidden/i.test(value);
}

export function isPrivyExit(error: unknown): boolean {
  const value = errorText(error);
  return /4001|exited_auth_flow|user_rejected|rejected|cancelled|canceled/i.test(value);
}

export function isPrivyNetworkError(error: unknown): boolean {
  const value = errorText(error);
  return /network|fetch|offline|timeout|chunk|dynamic import|load failed/i.test(value);
}
