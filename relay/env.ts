import { isAddress, type Address, type Hex } from "viem";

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

export function parseVoucherEnvironment(env: NodeJS.ProcessEnv): {
  sponsor: Address; signerKey: Hex; dailyBudgetWei: bigint; maxFeeWei: bigint;
} | undefined {
  const raw = env.VOUCHER_SPONSOR?.trim();
  if (!raw) return undefined;
  if (!isAddress(raw)) throw new Error("VOUCHER_SPONSOR must be an address");
  const signerKey = parsePrivateKey("VOUCHER_SIGNER_KEY", env.VOUCHER_SIGNER_KEY);
  if (signerKey.toLowerCase() === parsePrivateKey("RELAY_PRIVATE_KEY", env.RELAY_PRIVATE_KEY).toLowerCase()) {
    throw new Error("Voucher signer must differ from relay signer");
  }
  const dailyBudgetWei = parseNonnegativeWei(
    "VOUCHER_DAILY_BUDGET_WEI", env.VOUCHER_DAILY_BUDGET_WEI, 20_000_000_000_000_000n,
  );
  const maxFeeWei = parseNonnegativeWei("VOUCHER_MAX_FEE_WEI", env.VOUCHER_MAX_FEE_WEI, 1_000_000_000n);
  if (maxFeeWei === 0n) throw new Error("VOUCHER_MAX_FEE_WEI must be positive");
  return { sponsor: raw, signerKey, dailyBudgetWei, maxFeeWei };
}

function parseNonnegativeWei(name: string, raw: string | undefined, fallback: bigint): bigint {
  if (raw === undefined) return fallback;
  if (!/^[0-9]+$/.test(raw)) throw new Error(`${name} must be a nonnegative integer`);
  return BigInt(raw);
}
