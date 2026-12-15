import { generatePrivateKey } from "viem/accounts";
const storageKey = "fairslot.session-key";
export function getSessionKey(): `0x${string}` | null {
  try {
    let key = sessionStorage.getItem(storageKey);
    if (!key) {
      key = generatePrivateKey();
      sessionStorage.setItem(storageKey, key);
    }
    return key as `0x${string}`;
  } catch {
    return null;
  }
}
export function rotate(): `0x${string}` | null {
  try {
    sessionStorage.removeItem(storageKey);
  } catch {
    /* Storage can be disabled. */
  }
  return getSessionKey();
}
export const rotateSessionKey = rotate;
