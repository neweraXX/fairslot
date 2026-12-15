import { readFile, readdir, mkdir, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { JsonRpcClient } from "../sdk/rpc.js";
import { addresses } from "../sdk/fairslot.js";
import { runLiveMeasurement } from "./measure-live.js";
import { buildBoundaryDryRun } from "./boundary-model.js";
import { runLiveBoundary } from "./boundary-live.js";
import {
  buildDryRunMeasurement,
  formatMeasurementMarkdown,
  toJsonSafe,
} from "./measure-model.js";
import { scanSecrets } from "./secrets.js";
import {
  verifyDeploymentCode,
  verifyEvidenceRecord,
  type JsonRecord,
} from "./verify.js";
import type { Address } from "viem";

function option(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  return index < 0 ? undefined : args[index + 1];
}

function numberOption(args: string[], name: string, fallback: number): number {
  const value = option(args, name);
  const parsed = value === undefined ? fallback : Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new Error(`${name} must be a positive integer`);
  }
  return parsed;
}

function stringRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function evidenceRecords(value: unknown): JsonRecord[] {
  if (Array.isArray(value)) return value.flatMap(evidenceRecords);
  if (!stringRecord(value)) return [];
  if ("hash" in value || "txHash" in value) return [value];
  return Object.values(value).flatMap(evidenceRecords);
}

async function jsonFiles(path: string): Promise<string[]> {
  try {
    const entries = await readdir(path, { withFileTypes: true });
    const nested = await Promise.all(
      entries.map(async (entry) => {
        const child = join(path, entry.name);
        if (entry.isDirectory()) return jsonFiles(child);
        return entry.isFile() && entry.name.endsWith(".json") ? [child] : [];
      }),
    );
    return nested.flat();
  } catch {
    return [path];
  }
}

async function verifyCommand(args: string[]): Promise<void> {
  const evidencePath = option(args, "--evidence");
  if (!evidencePath) throw new Error("Usage: verify --evidence <file|dir>");
  const rpc = new JsonRpcClient(
    process.env.RPC_URL ?? "https://atlantic.dplabs-internal.com",
  );
  let count = 0;
  let failures = 0;
  for (const deployment of [
    {
      name: "FairSlotBook",
      address: addresses.book,
      artifact: "out/FairSlotBook.sol/FairSlotBook.json",
    },
    {
      name: "FairSlotToken",
      address: addresses.token,
      artifact: "out/FairSlotToken.sol/FairSlotToken.json",
    },
  ]) {
    try {
      const result = await verifyDeploymentCode(
        rpc,
        deployment.address,
        deployment.artifact,
      );
      console.log(
        `${result.passed ? "PASS" : "FAIL"} ${deployment.name} code ${result.actualCodeHash}`,
      );
      if (!result.passed) failures += 1;
    } catch (error) {
      console.log(
        `FAIL ${deployment.name} code: ${error instanceof Error ? error.message : "RPC error"}`,
      );
      failures += 1;
    }
  }
  for (const file of await jsonFiles(resolve(evidencePath))) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(await readFile(file, "utf8")) as unknown;
    } catch {
      console.log(`FAIL ${file}: invalid JSON`);
      failures += 1;
      continue;
    }
    for (const record of evidenceRecords(parsed)) {
      count += 1;
      try {
        const result = await verifyEvidenceRecord(record, rpc);
        console.log(
          `${result.passed ? "PASS" : "FAIL"} ${result.hash} ${result.reason}`,
        );
        if (!result.passed) failures += 1;
      } catch (error) {
        console.log(
          `FAIL ${String(record.hash ?? record.txHash ?? "unknown")}: ${error instanceof Error ? error.message : "RPC error"}`,
        );
        failures += 1;
      }
    }
  }
  if (count === 0) {
    console.error("FAIL: no transaction evidence found");
    failures += 1;
  }
  console.log(`Checked ${count} evidence records; ${failures} failed.`);
  if (failures) process.exitCode = 1;
}

async function measureCommand(args: string[]): Promise<void> {
  const cycles = numberOption(args, "--cycles", 1);
  const mode = option(args, "--mode") ?? "both";
  if (mode !== "sponsored" && mode !== "self" && mode !== "both") {
    throw new Error("--mode must be sponsored, self, or both");
  }
  const warmth = args.includes("--warm") ? "warm" : "cold";

  if (args.includes("--dry-run")) {
    const run = buildDryRunMeasurement(cycles, mode, warmth);
    const directory = resolve("evidence");
    await mkdir(directory, { recursive: true });
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    const jsonPath = join(directory, `measure-${timestamp}.json`);
    const markdownPath = join(directory, `measure-${timestamp}.md`);
    await writeFile(jsonPath, `${JSON.stringify(toJsonSafe(run), null, 2)}\n`);
    await writeFile(markdownPath, formatMeasurementMarkdown(run));
    console.log(JSON.stringify(toJsonSafe(run.summaries), null, 2));
    console.log(`Measurement evidence: ${jsonPath}`);
    console.log(`Measurement summary: ${markdownPath}`);
    return;
  }

  const payer = option(args, "--payer");
  const privateKey = process.env.FUNDER_PRIVATE_KEY;
  const rpcUrl = process.env.RPC_URL;
  if (!payer || !/^0x[0-9a-f]{40}$/i.test(payer)) {
    throw new Error("--payer must be a 20-byte address");
  }
  if (!privateKey || !/^0x[0-9a-f]{64}$/i.test(privateKey)) {
    throw new Error("FUNDER_PRIVATE_KEY must be set to a 32-byte hex key");
  }
  if (!rpcUrl) throw new Error("RPC_URL must be set for live measurement");
  const capArg = option(args, "--gas-price-cap");
  await runLiveMeasurement({
    cycles,
    mode,
    warmth,
    payer: payer as Address,
    rpcUrl,
    funderPrivateKey: privateKey as `0x${string}`,
    ...(capArg ? { gasPriceCap: BigInt(capArg) } : {}),
  });
}

async function boundaryCommand(args: string[]): Promise<void> {
  const now = new Date().toISOString();
  const path = `evidence/boundary-${now.replace(/[:.]/g, "-")}.json`;
  await mkdir("evidence", { recursive: true });
  const dryRun = args.includes("--dry-run");
  let output: unknown;
  if (dryRun) {
    output = {
      createdAt: now,
      dryRun: true,
      rows: buildBoundaryDryRun(),
    };
  } else {
    const payer = option(args, "--payer");
    const privateKey = process.env.FUNDER_PRIVATE_KEY;
    const rpcUrl = process.env.RPC_URL;
    if (!payer || !/^0x[0-9a-f]{40}$/i.test(payer)) {
      throw new Error("Live boundary requires --payer <address>");
    }
    if (!privateKey || !/^0x[0-9a-f]{64}$/i.test(privateKey)) {
      throw new Error("Live boundary requires FUNDER_PRIVATE_KEY");
    }
    if (!rpcUrl) throw new Error("Live boundary requires RPC_URL");
    const cap = option(args, "--gas-price-cap");
    const observedTransactions: Record<string, unknown> = {};
    await writeFile(
      path,
      `${JSON.stringify({ createdAt: now, dryRun: false, state: "running", observedTransactions }, null, 2)}\n`,
    );
    output = {
      createdAt: now,
      dryRun: false,
      result: await runLiveBoundary({
        rpcUrl,
        funderPrivateKey: privateKey as `0x${string}`,
        payer: payer as Address,
        onEvidence: async (label, evidence) => {
          observedTransactions[label] = evidence;
          await writeFile(
            path,
            `${JSON.stringify(
              toJsonSafe({
                createdAt: now,
                dryRun: false,
                state: "running",
                observedTransactions,
              }),
              null,
              2,
            )}\n`,
          );
        },
        ...(cap ? { gasPriceCap: BigInt(cap) } : {}),
      }),
    };
  }
  // The result holds BigInt values (preflight gas and fees); toJsonSafe turns them into strings.
  await writeFile(path, `${JSON.stringify(toJsonSafe(output), null, 2)}\n`);
  console.log(JSON.stringify(toJsonSafe(output), null, 2));
  console.log(`Boundary evidence: ${path}`);
}

async function secretsCommand(args: string[]): Promise<void> {
  const stdinText = args.includes("--stdin")
    ? await new Promise<string>((resolveText, reject) => {
        let data = "";
        process.stdin.setEncoding("utf8");
        process.stdin.on("data", (chunk: string) => {
          data += chunk;
        });
        process.stdin.on("end", () => resolveText(data));
        process.stdin.on("error", reject);
      })
    : undefined;
  const result = await scanSecrets({
    root: process.cwd(),
    ...(stdinText === undefined ? {} : { stdinText }),
    ...(process.env.KEYS_FILE ? { keyFile: process.env.KEYS_FILE } : {}),
  });
  for (const notice of result.notices) console.log(`NOTICE ${notice}`);
  for (const finding of result.findings) console.log(`FAIL ${finding}`);
  if (result.findings.length === 0)
    console.log("PASS no secret-like values found");
  if (result.findings.length > 0) process.exitCode = 1;
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  if (command === "verify") return verifyCommand(args);
  if (command === "measure") return measureCommand(args);
  if (command === "boundary") return boundaryCommand(args);
  if (command === "check-secrets") return secretsCommand(args);
  throw new Error(
    "Commands: verify, measure, boundary, check-secrets [--stdin]",
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Unknown error");
  process.exitCode = 1;
});
