import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  serialize53Signed,
  parse53,
  recoverSender53,
  sign53,
  serialize53Unsigned,
  digest53,
  type SignedTx53,
  type Tx53,
} from "./tx53.js";
import type { Address, Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
type RpcTx = {
  chainId: string;
  nonce: string;
  maxPriorityFeePerGas: string;
  maxFeePerGas: string;
  gas: string;
  to: string;
  value: string;
  input: string;
  accessList: { address: string; storageKeys: string[] }[];
  payer: string;
  payerData: string;
  r: string;
  s: string;
  v: string;
  from: string;
};
test("rebuilds all seven published Atlantic 0x53 transactions", async () => {
  const rows = JSON.parse(
    readFileSync("sdk/test/fixtures/atlantic-0x53-txs.json", "utf8"),
  ) as { hash: string; tx: RpcTx }[];
  assert.equal(rows.length, 7);
  for (const { hash, tx } of rows) {
    const signed: SignedTx53 = {
      chainId: BigInt(tx.chainId),
      nonce: BigInt(tx.nonce),
      maxPriorityFeePerGas: BigInt(tx.maxPriorityFeePerGas),
      maxFeePerGas: BigInt(tx.maxFeePerGas),
      gasLimit: BigInt(tx.gas),
      to: tx.to as Address,
      value: BigInt(tx.value),
      data: tx.input as Hex,
      accessList: tx.accessList.map((a) => ({
        address: a.address as Address,
        storageKeys: a.storageKeys as Hex[],
      })),
      payer: tx.payer as Address,
      payerData: tx.payerData as Hex,
      yParity: Number(BigInt(tx.v)) as 0 | 1,
      r: tx.r as Hex,
      s: tx.s as Hex,
    };
    const raw = serialize53Signed(signed);
    assert.equal((await import("viem")).keccak256(raw), hash);
    assert.equal(
      (await recoverSender53(signed)).toLowerCase(),
      tx.from.toLowerCase(),
    );
    const parsed = parse53(raw, 688689n);
    assert.equal(serialize53Signed(parsed), raw);
    assert.equal(BigInt(parsed.r), BigInt(signed.r));
    assert.equal(BigInt(parsed.s), BigInt(signed.s));
  }
});
test("rejects wrong prefix, field counts and chain id with named errors", () => {
  assert.throws(() => parse53("0x02c0"), /InvalidType53/);
  assert.throws(() => parse53("0x53c0"), /InvalidFieldCount/);
});
test("matches the starter kit generated deterministic vector", async () => {
  const vector = JSON.parse(
    readFileSync("sdk/test/vectors/starter.json", "utf8"),
  ) as {
    vectors: { raw: Hex; hash: Hex; sender: Address; digest: Hex }[];
    starterCommit: string;
  };
  assert.equal(
    vector.starterCommit,
    readFileSync("_ref/evidence/STARTER_COMMIT", "utf8").trim(),
  );
  const item = vector.vectors[0]!;
  const tx = parse53(item.raw, 688689n);
  assert.equal((await import("viem")).keccak256(item.raw), item.hash);
  assert.equal(digest53(tx), item.digest);
  assert.equal(await recoverSender53(tx), item.sender);
  assert.equal(serialize53Signed(tx), item.raw);
});
function rlp(value: Hex | Array<Hex | Array<Hex>>): Hex {
  if (Array.isArray(value)) {
    const body = value
      .map(rlp)
      .map((x) => x.slice(2))
      .join("");
    const n = body.length / 2;
    if (n <= 55) return `0x${(0xc0 + n).toString(16)}${body}` as Hex;
    const l = n.toString(16).padStart(2, "0");
    const lb = l.length / 2;
    return `0x${(0xf7 + lb).toString(16)}${l}${body}` as Hex;
  }
  const n = (value.length - 2) / 2;
  if (n === 1 && Number.parseInt(value.slice(2, 4), 16) < 0x80) return value;
  if (n <= 55)
    return `0x${(0x80 + n).toString(16).padStart(2, "0")}${value.slice(2)}` as Hex;
  throw new Error("test RLP long scalar unsupported");
}
const qty = (n: bigint): Hex =>
  n === 0n
    ? "0x"
    : (`0x${n.toString(16).padStart(n.toString(16).length + (n.toString(16).length % 2), "0")}` as Hex);
test("rejects noncanonical signature integers, field count, payer size, parity and wrong chain", () => {
  const vector = JSON.parse(
    readFileSync("sdk/test/vectors/starter.json", "utf8"),
  ) as { vectors: { raw: Hex }[] };
  const good = parse53(vector.vectors[0]!.raw);
  const fields: Hex | Array<Hex | Array<Hex>> = [
    qty(good.chainId),
    qty(good.nonce),
    qty(good.maxPriorityFeePerGas),
    qty(good.maxFeePerGas),
    qty(good.gasLimit),
    good.to!,
    qty(good.value),
    good.data,
    [],
    good.payer,
    good.payerData,
    qty(BigInt(good.yParity)),
    good.r,
    good.s,
  ];
  const raw = (f: typeof fields): Hex => `0x53${rlp(f).slice(2)}` as Hex;
  assert.throws(
    () => parse53(raw(fields.slice(0, 13) as typeof fields)),
    /InvalidFieldCount/,
  );
  assert.throws(
    () => parse53(raw([...fields, "0x"] as typeof fields)),
    /InvalidFieldCount/,
  );
  const badPayer = [...fields];
  badPayer[9] = `0x${"11".repeat(19)}` as Hex;
  assert.throws(
    () => parse53(raw(badPayer as typeof fields)),
    /InvalidPayerLength/,
  );
  const badParity = [...fields];
  badParity[11] = qty(2n);
  assert.throws(
    () => parse53(raw(badParity as typeof fields)),
    /InvalidYParity/,
  );
  const badR = [...fields];
  badR[12] = `0x00${good.r.slice(2)}` as Hex;
  assert.throws(() => parse53(raw(badR as typeof fields)), /InvalidR/);
  const badS = [...fields];
  badS[13] = `0x00${good.s.slice(2)}` as Hex;
  assert.throws(() => parse53(raw(badS as typeof fields)), /InvalidS/);
  assert.throws(() => parse53(vector.vectors[0]!.raw, 1n), /InvalidChainId/);
});
const baseTx: Tx53 = {
  chainId: 688689n,
  nonce: 0n,
  maxPriorityFeePerGas: 0n,
  maxFeePerGas: 2_000_000_000n,
  gasLimit: 21_000n,
  to: "0x0000000000000000000000000000000000000002",
  value: 0n,
  data: "0x",
  accessList: [],
  payer: "0x0000000000000000000000000000000000000003",
  payerData: "0x",
};

test("signs and recovers a transaction with a raw private key", async () => {
  const privateKey = `0x${"00".repeat(31)}01` as Hex;
  const account = privateKeyToAccount(privateKey);
  const signed = await sign53(baseTx, privateKey);
  assert.equal(await recoverSender53(signed), account.address);
});

test("signs and recovers a transaction with a viem account", async () => {
  const account = privateKeyToAccount(`0x${"00".repeat(31)}02` as Hex);
  const signed = await sign53(baseTx, account);
  assert.equal(await recoverSender53(signed), account.address);
});

test("uses canonical zero integer RLP encoding", () => {
  const unsigned = serialize53Unsigned(baseTx);
  assert.equal(unsigned.startsWith("0x53"), true);
  assert.equal(digest53(baseTx).length, 66);
  assert.ok(unsigned.includes("830a82318080"));
});

test("roundtrips a nonempty access list and payer data", () => {
  const account = privateKeyToAccount(`0x${"00".repeat(31)}03` as Hex);
  return sign53(
    {
      ...baseTx,
      accessList: [
        {
          address: "0x0000000000000000000000000000000000000004",
          storageKeys: [`0x${"55".repeat(32)}`],
        },
      ],
      payerData: "0x123456",
    },
    account,
  ).then((signed) => {
    const raw = serialize53Signed(signed);
    const decoded = parse53(raw, 688689n);
    assert.equal(decoded.payerData, "0x123456");
    assert.deepEqual(decoded.accessList, signed.accessList);
  });
});

test("rejects payer addresses that are not exactly 20 bytes", () => {
  assert.throws(
    () =>
      serialize53Unsigned({
        ...baseTx,
        payer: "0x00000000000000000000000000000000000003" as Address,
      }),
    /InvalidPayerLength/,
  );
});

test("rejects negative integer fields", () => {
  assert.throws(
    () => serialize53Unsigned({ ...baseTx, nonce: -1n }),
    /NegativeInteger/,
  );
});

test("rejects invalid hex data before serialization", () => {
  assert.throws(
    () => serialize53Unsigned({ ...baseTx, data: "0x123" as Hex }),
    /InvalidHex/,
  );
});

test("rejects invalid parity when serializing signed transactions", () => {
  const signer = privateKeyToAccount(`0x${"00".repeat(31)}04` as Hex);
  return sign53(baseTx, signer).then((signed) => {
    assert.throws(
      () => serialize53Signed({ ...signed, yParity: 2 as 0 | 1 }),
      /InvalidYParity/,
    );
  });
});
