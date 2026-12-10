import { readFile } from "node:fs/promises";
import { keccak256, type Address, type Hex } from "viem";
import { addresses } from "../sdk/fairslot.js";

export type JsonRecord = Record<string, unknown>;

export interface ReadonlyRpc {
  call<T>(method: string, params?: unknown[], readOnly?: boolean): Promise<T>;
}

interface BytecodeArtifact {
  deployedBytecode: {
    object: string;
    immutableReferences?: Record<string, { start: number; length: number }[]>;
  };
}

export interface VerifyResult {
  hash: string;
  passed: boolean;
  reason: string;
  codeCheck?: { address: string; passed: boolean; actualCodeHash: Hex };
}

function asRecord(value: unknown): JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as JsonRecord)
    : {};
}

function asText(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  return undefined;
}

function numericValue(value: unknown): bigint | null {
  const text = asText(value);
  if (!text) return null;
  const wrapped = text.match(/\((0x[\da-f]+)\)/i)?.[1] ?? text;
  try {
    return BigInt(wrapped);
  } catch {
    return null;
  }
}

function sameValue(actual: unknown, expected: unknown): boolean {
  if (actual === undefined || expected === undefined || expected === null) {
    return false;
  }
  const actualNumber = numericValue(actual);
  const expectedNumber = numericValue(expected);
  if (actualNumber !== null && expectedNumber !== null) {
    return actualNumber === expectedNumber;
  }
  return String(actual).toLowerCase() === String(expected).toLowerCase();
}

function scrubImmutableReferences(
  bytecode: string,
  references: BytecodeArtifact["deployedBytecode"]["immutableReferences"],
): string {
  let normalized = bytecode.replace(/^0x/i, "").toLowerCase();
  for (const entries of Object.values(references ?? {})) {
    for (const reference of entries) {
      const start = reference.start * 2;
      const length = reference.length * 2;
      normalized = `${normalized.slice(0, start)}${"0".repeat(length)}${normalized.slice(start + length)}`;
    }
  }
  return normalized;
}

async function compareRuntimeCode(
  rpc: ReadonlyRpc,
  address: Address,
  artifactPath: string,
): Promise<{ passed: boolean; codeHash: Hex }> {
  const artifact = JSON.parse(
    await readFile(artifactPath, "utf8"),
  ) as BytecodeArtifact;
  const actualCode = await rpc.call<Hex>("eth_getCode", [address, "latest"]);
  const expected = scrubImmutableReferences(
    artifact.deployedBytecode.object,
    artifact.deployedBytecode.immutableReferences,
  );
  const actual = scrubImmutableReferences(
    actualCode,
    artifact.deployedBytecode.immutableReferences,
  );
  return {
    passed: expected === actual,
    codeHash: keccak256(actualCode),
  };
}

export async function verifyDeploymentCode(
  rpc: ReadonlyRpc,
  address: Address,
  artifactPath: string,
): Promise<{ passed: boolean; actualCodeHash: Hex }> {
  const result = await compareRuntimeCode(rpc, address, artifactPath);
  return { passed: result.passed, actualCodeHash: result.codeHash };
}

export async function verifyEvidenceRecord(
  evidence: JsonRecord,
  rpc: ReadonlyRpc,
  artifactPaths = {
    book: "out/FairSlotBook.sol/FairSlotBook.json",
    token: "out/FairSlotToken.sol/FairSlotToken.json",
  },
): Promise<VerifyResult> {
  const tx = asRecord(evidence.tx);
  const receipt = asRecord(evidence.receipt);
  const hash =
    asText(evidence.hash) ??
    asText(evidence.txHash) ??
    asText(tx.hash) ??
    asText(receipt.transactionHash) ??
    "";
  if (!/^0x[0-9a-f]{64}$/i.test(hash)) {
    return {
      hash,
      passed: false,
      reason: "Evidence transaction hash is missing or malformed.",
    };
  }

  const [actualTx, actualReceipt] = await Promise.all([
    rpc.call<JsonRecord | null>("eth_getTransactionByHash", [hash]),
    rpc.call<JsonRecord | null>("eth_getTransactionReceipt", [hash]),
  ]);
  if (!actualTx || !actualReceipt) {
    return {
      hash,
      passed: false,
      reason: "Transaction or receipt was not found.",
    };
  }

  const expected = {
    blockHash: evidence.blockHash ?? receipt.blockHash,
    blockNumber: evidence.blockNumber ?? receipt.blockNumber,
    type: evidence.type ?? tx.type,
    status: evidence.status ?? evidence.statusRaw ?? receipt.status,
    from: evidence.from ?? evidence.sender ?? tx.from,
    to: evidence.to ?? tx.to,
    payer: evidence.payer ?? tx.payer,
    gasUsed: evidence.gasUsed ?? receipt.gasUsed,
  };
  const actual = {
    hash: actualTx.hash,
    blockHash: actualReceipt.blockHash,
    blockNumber: actualReceipt.blockNumber,
    type: actualTx.type,
    status: actualReceipt.status,
    from: actualTx.from,
    to: actualTx.to,
    payer: actualTx.payer,
    gasUsed: actualReceipt.gasUsed,
  };

  const compared = [
    sameValue(actual.hash, hash),
    sameValue(actual.blockHash, expected.blockHash),
    sameValue(actual.blockNumber, expected.blockNumber),
    sameValue(actual.type, expected.type),
    sameValue(actual.status, expected.status),
    sameValue(actual.from, expected.from),
    sameValue(actual.to, expected.to),
    sameValue(actual.payer, expected.payer),
    sameValue(actual.gasUsed, expected.gasUsed),
  ];
  if (compared.some((passed) => !passed)) {
    return {
      hash,
      passed: false,
      reason:
        "At least one recorded transaction or receipt field differs or is missing.",
    };
  }

  const target = asText(actualTx.to)?.toLowerCase();
  let codeCheck: VerifyResult["codeCheck"];
  if (
    target === addresses.book.toLowerCase() ||
    target === addresses.token.toLowerCase()
  ) {
    const address =
      target === addresses.book.toLowerCase()
        ? addresses.book
        : addresses.token;
    const artifactPath =
      address === addresses.book ? artifactPaths.book : artifactPaths.token;
    const code = await compareRuntimeCode(rpc, address, artifactPath);
    const expectedCodeHash = asText(evidence.codeHash);
    const codeHashMatches =
      !expectedCodeHash ||
      expectedCodeHash.toLowerCase() === code.codeHash.toLowerCase();
    codeCheck = {
      address,
      passed: code.passed && codeHashMatches,
      actualCodeHash: code.codeHash,
    };
    if (!codeCheck.passed) {
      return {
        hash,
        passed: false,
        reason: "Target runtime code does not match build evidence.",
        codeCheck,
      };
    }
  }

  return {
    hash,
    passed: true,
    reason: "Transaction, receipt, and applicable runtime code match.",
    ...(codeCheck ? { codeCheck } : {}),
  };
}

export function collectEvidence(
  value: unknown,
  rows: JsonRecord[] = [],
): JsonRecord[] {
  if (Array.isArray(value)) {
    for (const item of value) collectEvidence(item, rows);
    return rows;
  }
  if (typeof value !== "object" || value === null) return rows;

  const record = value as JsonRecord;
  if (typeof record.hash === "string" || typeof record.txHash === "string") {
    rows.push(record);
  }
  for (const [key, child] of Object.entries(record)) {
    if (
      [
        "tx",
        "receipt",
        "result",
        "forensics",
        "steps",
        "transactions",
        "aRevertStep",
        "bControl",
        "cSpoofAttempt",
      ].includes(key)
    ) {
      collectEvidence(child, rows);
    }
  }
  return rows;
}
