import type { Hex } from "viem";

// Reads a private key from an environment variable. Hosting dashboards and `pbcopy` often add a
// trailing newline or quotes, so the value is cleaned first. The key itself is never put in an error.
export function parsePrivateKey(name: string, raw: string | undefined): Hex {
  if (!raw) throw new Error(`Missing ${name}`);
  let value = raw.trim().replace(/^["']|["']$/g, "").trim();
  if (/^[0-9a-fA-F]{64}$/.test(value)) value = `0x${value}`;
  if (!/^0x[0-9a-fA-F]{64}$/.test(value)) {
    throw new Error(`${name} must be a 32-byte hex key: 0x followed by 64 hex characters (got ${value.length} characters)`);
  }
  return value as Hex;
}
