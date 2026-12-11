import {
  recoverTypedDataAddress,
  type Address,
  type LocalAccount,
  type TypedDataDefinition,
} from "viem";

export type TypedData = TypedDataDefinition;
export interface TypedSigner {
  address: Address;
  signTypedData(typed: TypedData): Promise<`0x${string}`>;
}

export class SignatureMismatch extends Error {
  constructor() { super("SignatureMismatch"); this.name = "SignatureMismatch"; }
}
export class UserRejected extends Error { constructor() { super("UserRejected"); this.name = "UserRejected"; } }
export class Unauthorized extends Error { constructor() { super("Unauthorized"); this.name = "Unauthorized"; } }
export class ChainNotAdded extends Error { constructor() { super("ChainNotAdded"); this.name = "ChainNotAdded"; } }

function mapWalletError(error: unknown): never {
  const code = typeof error === "object" && error !== null && "code" in error
    ? Number((error as { code: unknown }).code) : undefined;
  if (code === 4001) throw new UserRejected();
  if (code === 4100) throw new Unauthorized();
  if (code === 4902) throw new ChainNotAdded();
  throw error;
}

function decimalBigInts(value: unknown): unknown {
  if (typeof value === "bigint") return value.toString(10);
  if (Array.isArray(value)) return value.map(decimalBigInts);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, decimalBigInts(item)]));
  }
  return value;
}

export function normalizeTypedData(typed: TypedData): Record<string, unknown> {
  const normalized = decimalBigInts(typed) as Record<string, unknown>;
  const types = normalized.types as Record<string, unknown>;
  if (!types.EIP712Domain) {
    const domain = normalized.domain as Record<string, unknown>;
    const fields = [
      ["name", "string"], ["version", "string"], ["chainId", "uint256"],
      ["verifyingContract", "address"], ["salt", "bytes32"],
    ] as const;
    types.EIP712Domain = fields.filter(([name]) => domain[name] !== undefined)
      .map(([name, type]) => ({ name, type }));
  }
  return normalized;
}

export function fromLocalAccount(account: LocalAccount): TypedSigner {
  return { address: account.address, signTypedData: (typed) => account.signTypedData(typed as never) };
}

export interface Eip1193Provider {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
}

export function fromEip1193(provider: Eip1193Provider, address: Address): TypedSigner {
  return {
    address,
    async signTypedData(typed) {
      try {
        return await provider.request({ method: "eth_signTypedData_v4", params: [address, JSON.stringify(normalizeTypedData(typed))] }) as `0x${string}`;
      } catch (error) { return mapWalletError(error); }
    },
  };
}

export function fromSignFunction(address: Address, fn: (typed: Record<string, unknown>) => Promise<`0x${string}`>): TypedSigner {
  return { address, async signTypedData(typed) { return fn(normalizeTypedData(typed)); } };
}

export async function signAndVerify(signer: TypedSigner, typed: TypedData): Promise<`0x${string}`> {
  const signature = await signer.signTypedData(typed);
  const recovered = await recoverTypedDataAddress({ ...typed, signature } as never);
  if (recovered.toLowerCase() !== signer.address.toLowerCase()) throw new SignatureMismatch();
  return signature;
}
