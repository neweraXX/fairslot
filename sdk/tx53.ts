import {
  keccak256,
  recoverAddress,
  hexToBytes,
  bytesToHex,
  toBytes,
  type Hex,
  type Address,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";

export const TX53 = 0x53;
export const WILLPAY_SELECTOR = "0x1e0cf379";
export interface Tx53 {
  chainId: bigint;
  nonce: bigint;
  maxPriorityFeePerGas: bigint;
  maxFeePerGas: bigint;
  gasLimit: bigint;
  to: Address | null;
  value: bigint;
  data: Hex;
  accessList: readonly { address: Address; storageKeys: readonly Hex[] }[];
  payer: Address;
  payerData: Hex;
}
export interface SignedTx53 extends Tx53 {
  yParity: 0 | 1;
  r: Hex;
  s: Hex;
}
const bytes = (hex: Hex): Hex => {
  if (!/^0x(?:[0-9a-fA-F]{2})*$/.test(hex)) throw new Error("InvalidHex");
  return hex;
};
function uint(n: bigint): Hex {
  if (n < 0n) throw new Error("NegativeInteger");
  if (n === 0n) return "0x";
  let x = n.toString(16);
  if (x.length % 2) x = `0${x}`;
  return `0x${x}`;
}
function addr(a: Address | null): Hex {
  if (a === null) return "0x";
  const b = bytes(a);
  if (hexToBytes(b).length !== 20) throw new Error("InvalidAddressLength");
  return b.toLowerCase() as Hex;
}
type RlpValue = Hex | RlpValue[];
function rlpEncode(value: RlpValue): Uint8Array {
  if (Array.isArray(value)) {
    const body = value.map(rlpEncode).reduce((a, b) => {
      const c = new Uint8Array(a.length + b.length);
      c.set(a);
      c.set(b, a.length);
      return c;
    }, new Uint8Array());
    return prefix(body, 0xc0, 0xf7);
  }
  const data = hexToBytes(value);
  if (data.length === 1 && data[0]! < 0x80) return data;
  return prefix(data, 0x80, 0xb7);
}
function prefix(data: Uint8Array, short: number, long: number): Uint8Array {
  if (data.length <= 55) {
    const out = new Uint8Array(data.length + 1);
    out[0] = short + data.length;
    out.set(data, 1);
    return out;
  }
  const len = toBytes(
    `0x${data.length.toString(16).padStart(data.length.toString(16).length + (data.length.toString(16).length % 2), "0")}`,
  );
  const out = new Uint8Array(1 + len.length + data.length);
  out[0] = long + len.length;
  out.set(len, 1);
  out.set(data, 1 + len.length);
  return out;
}
function decodeRlp(bytes_: Uint8Array): RlpValue {
  let cursor = 0;
  const parse = (): RlpValue => {
    if (cursor >= bytes_.length) throw new Error("InvalidRlp");
    const b = bytes_[cursor++]!;
    if (b < 0x80) return bytesToHex(Uint8Array.of(b));
    if (b <= 0xb7) {
      const n = b - 0x80;
      if (cursor + n > bytes_.length) throw new Error("InvalidRlp");
      const v = bytes_.slice(cursor, cursor + n);
      cursor += n;
      return bytesToHex(v);
    }
    if (b <= 0xbf) {
      const l = b - 0xb7;
      const size = Number(BigInt(bytesToHex(bytes_.slice(cursor, cursor + l))));
      cursor += l;
      if (size <= 55 || cursor + size > bytes_.length)
        throw new Error("InvalidRlp");
      const v = bytes_.slice(cursor, cursor + size);
      cursor += size;
      return bytesToHex(v);
    }
    let size: number;
    if (b <= 0xf7) size = b - 0xc0;
    else {
      const l = b - 0xf7;
      size = Number(BigInt(bytesToHex(bytes_.slice(cursor, cursor + l))));
      cursor += l;
      if (size <= 55) throw new Error("InvalidRlp");
    }
    const end = cursor + size;
    if (end > bytes_.length) throw new Error("InvalidRlp");
    const values: RlpValue[] = [];
    while (cursor < end) values.push(parse());
    if (cursor !== end) throw new Error("InvalidRlp");
    return values;
  };
  const result = parse();
  if (cursor !== bytes_.length) throw new Error("InvalidRlp");
  return result;
}
function list(tx: Tx53): RlpValue[] {
  return [
    uint(tx.chainId),
    uint(tx.nonce),
    uint(tx.maxPriorityFeePerGas),
    uint(tx.maxFeePerGas),
    uint(tx.gasLimit),
    addr(tx.to),
    uint(tx.value),
    bytes(tx.data),
    tx.accessList.map((x) => [addr(x.address), [...x.storageKeys].map(bytes)]),
    addr(tx.payer),
    bytes(tx.payerData),
  ];
}
export function serialize53Unsigned(tx: Tx53): Hex {
  if (hexToBytes(tx.payer).length !== 20) throw new Error("InvalidPayerLength");
  return bytesToHex(new Uint8Array([TX53, ...rlpEncode(list(tx))])) as Hex;
}
export function digest53(tx: Tx53): Hex {
  const raw = serialize53Unsigned(tx);
  return keccak256(raw);
}
export async function sign53(
  tx: Tx53,
  signer:
    | Hex
    | {
        address: Address;
        sign?: ((parameters: { hash: Hex }) => Promise<Hex>) | undefined;
      },
): Promise<SignedTx53> {
  const account =
    typeof signer === "string" ? privateKeyToAccount(signer) : signer;
  if (!account.sign) throw new Error("SignerDoesNotSupportHashSigning");
  const sig = await account.sign({ hash: digest53(tx) });
  const compact = sig.slice(2);
  const r = `0x${compact.slice(0, 64)}` as Hex;
  const s = `0x${compact.slice(64, 128)}` as Hex;
  const v = Number.parseInt(compact.slice(128, 130), 16);
  return { ...tx, yParity: (v >= 27 ? v - 27 : v) as 0 | 1, r, s };
}
function scalar(h: Hex): Hex {
  const n = BigInt(h);
  return uint(n);
}
export function serialize53Signed(tx: SignedTx53): Hex {
  if (tx.yParity !== 0 && tx.yParity !== 1) throw new Error("InvalidYParity");
  const raw = rlpEncode([
    ...list(tx),
    uint(BigInt(tx.yParity)),
    scalar(tx.r),
    scalar(tx.s),
  ]);
  return bytesToHex(new Uint8Array([TX53, ...raw])) as Hex;
}
const readBytes = (v: unknown, field: string): Hex => {
  if (typeof v !== "string" || !/^0x(?:[0-9a-f]{2})*$/i.test(v))
    throw new Error(`Invalid${field}`);
  return v.toLowerCase() as Hex;
};
const readUint = (v: unknown, field: string): bigint => {
  const h = readBytes(v, field);
  if (h.length > 4 && h.slice(2, 4) === "00")
    throw new Error(`NonCanonical${field}`);
  return h === "0x" ? 0n : BigInt(h);
};
export function parse53(raw: Hex, expectedChainId?: bigint): SignedTx53 {
  if (!raw.startsWith("0x53")) throw new Error("InvalidType53");
  let fields: unknown;
  try {
    fields = decodeRlp(hexToBytes(`0x${raw.slice(4)}` as Hex));
  } catch {
    throw new Error("InvalidRlp");
  }
  if (!Array.isArray(fields)) throw new Error("InvalidRlpFields");
  if (fields.length !== 14)
    throw new Error(`InvalidFieldCount:${fields.length}`);
  const f = fields as unknown[];
  const chainId = readUint(f[0], "ChainId");
  if (expectedChainId !== undefined && chainId !== expectedChainId)
    throw new Error("InvalidChainId");
  const toHex = readBytes(f[5], "To");
  if (toHex !== "0x" && hexToBytes(toHex).length !== 20)
    throw new Error("InvalidToLength");
  const payer = readBytes(f[9], "Payer");
  if (hexToBytes(payer).length !== 20) throw new Error("InvalidPayerLength");
  const al = f[8];
  if (!Array.isArray(al)) throw new Error("InvalidAccessList");
  const accessList = al.map((entry) => {
    if (!Array.isArray(entry) || entry.length !== 2 || !Array.isArray(entry[1]))
      throw new Error("InvalidAccessListEntry");
    const a = readBytes(entry[0], "AccessListAddress");
    if (hexToBytes(a).length !== 20)
      throw new Error("InvalidAccessListAddressLength");
    return {
      address: a as Address,
      storageKeys: (entry[1] as unknown[]).map((k) => {
        const key = readBytes(k, "StorageKey");
        if (hexToBytes(key).length !== 32)
          throw new Error("InvalidStorageKeyLength");
        return key;
      }),
    };
  });
  const y = readUint(f[11], "YParity");
  if (y !== 0n && y !== 1n) throw new Error("InvalidYParity");
  for (const [i, name] of [
    [12, "R"],
    [13, "S"],
  ] as const) {
    const h = readBytes(f[i], name);
    if (h === "0x" || hexToBytes(h).length > 32)
      throw new Error(`Invalid${name}`);
  }
  const tx: SignedTx53 = {
    chainId,
    nonce: readUint(f[1], "Nonce"),
    maxPriorityFeePerGas: readUint(f[2], "PriorityFee"),
    maxFeePerGas: readUint(f[3], "MaxFee"),
    gasLimit: readUint(f[4], "GasLimit"),
    to: toHex === "0x" ? null : (toHex as Address),
    value: readUint(f[6], "Value"),
    data: readBytes(f[7], "Data"),
    accessList,
    payer: payer as Address,
    payerData: readBytes(f[10], "PayerData"),
    yParity: Number(y) as 0 | 1,
    r: `0x${readBytes(f[12], "R").slice(2).padStart(64, "0")}` as Hex,
    s: `0x${readBytes(f[13], "S").slice(2).padStart(64, "0")}` as Hex,
  };
  if (serialize53Signed(tx).toLowerCase() !== raw.toLowerCase())
    throw new Error("NonCanonicalRlp");
  return tx;
}
export async function recoverSender53(tx: SignedTx53): Promise<Address> {
  return recoverAddress({
    hash: digest53(tx),
    signature: { r: tx.r, s: tx.s, yParity: tx.yParity },
  });
}
export const rawBytes = (h: Hex): Uint8Array => toBytes(h);
