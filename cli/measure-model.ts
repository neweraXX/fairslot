export type MeasureBranch = "sponsored" | "self";
export type MeasureWarmth = "cold" | "warm";

export interface CycleMeasurement {
  branch: MeasureBranch;
  warmth: MeasureWarmth;
  cycle: number;
  systemFeeWei: bigint;
  quotaReservedWei: bigint;
  customerProsWei: bigint;
  customerTxCount: number;
  customerSignatureCount: number;
  failedTxCount: number;
}

export interface ScenarioSummary {
  branch: MeasureBranch;
  warmth: MeasureWarmth;
  /** Completed cycles only: every transaction in the cycle succeeded. */
  sampleCount: number;
  /** Cycles with any failed or rejected transaction; excluded from the statistics, kept in raw evidence. */
  incompleteCycleCount: number;
  systemFeeWei: { median: bigint; minimum: bigint; maximum: bigint };
  quotaReservedWei: { median: bigint; minimum: bigint; maximum: bigint };
  customerProsWei: { median: bigint; minimum: bigint; maximum: bigint };
  customerTxCount: { median: number; minimum: number; maximum: number };
  customerSignatureCount: { median: number; minimum: number; maximum: number };
  failedTxCount: { median: number; minimum: number; maximum: number };
}

export interface MeasurementTransaction {
  cycle: number;
  branch: MeasureBranch;
  warmth: MeasureWarmth;
  operation: string;
  role: "customer" | "shop" | "funder" | "relay";
  phase: "setup" | "cycle";
  hash: string | null;
  status: number | null;
  feeWei: bigint;
  quotaReservedWei: bigint;
  evidence?: unknown;
  error?: string;
}

export interface MeasurementRun {
  dryRun: boolean;
  cycles: CycleMeasurement[];
  transactions: MeasurementTransaction[];
  summaries: ScenarioSummary[];
  conditionNotes: string[];
}

function median(values: readonly bigint[]): bigint {
  const sorted = [...values].sort((left, right) =>
    left < right ? -1 : left > right ? 1 : 0,
  );
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle]!;
  return (sorted[middle - 1]! + sorted[middle]!) / 2n;
}

function numberMedian(values: readonly number[]): number {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle]!;
  return (sorted[middle - 1]! + sorted[middle]!) / 2;
}

function summarizeBigInt(values: readonly bigint[]) {
  return {
    median: median(values),
    minimum: values.reduce((min, value) => (value < min ? value : min)),
    maximum: values.reduce((max, value) => (value > max ? value : max)),
  };
}

function summarizeNumber(values: readonly number[]) {
  return {
    median: numberMedian(values),
    minimum: Math.min(...values),
    maximum: Math.max(...values),
  };
}

export function summarizeMeasurements(
  cycles: readonly CycleMeasurement[],
): ScenarioSummary[] {
  const groups = new Map<string, CycleMeasurement[]>();
  for (const cycle of cycles) {
    const key = `${cycle.branch}:${cycle.warmth}`;
    const group = groups.get(key) ?? [];
    group.push(cycle);
    groups.set(key, group);
  }

  return [...groups.values()].map((all) => {
    const group = all.filter((item) => item.failedTxCount === 0);
    const summary = summarizeGroup(group.length > 0 ? group : all);
    return {
      ...summary,
      branch: all[0]!.branch,
      warmth: all[0]!.warmth,
      sampleCount: group.length,
      incompleteCycleCount: all.length - group.length,
    };
  });
}

function summarizeGroup(group: readonly CycleMeasurement[]) {
  return {
    systemFeeWei: summarizeBigInt(group.map((item) => item.systemFeeWei)),
    quotaReservedWei: summarizeBigInt(
      group.map((item) => item.quotaReservedWei),
    ),
    customerProsWei: summarizeBigInt(group.map((item) => item.customerProsWei)),
    customerTxCount: summarizeNumber(group.map((item) => item.customerTxCount)),
    customerSignatureCount: summarizeNumber(
      group.map((item) => item.customerSignatureCount),
    ),
    failedTxCount: summarizeNumber(group.map((item) => item.failedTxCount)),
  };
}

function standardTransaction(
  cycle: number,
  branch: MeasureBranch,
  warmth: MeasureWarmth,
  operation: string,
  role: MeasurementTransaction["role"],
  gas: bigint,
  feePerGas: bigint,
  quota = 0n,
): MeasurementTransaction {
  return {
    cycle,
    branch,
    warmth,
    operation,
    role,
    phase: "cycle",
    hash: `0x${(cycle + operation.length).toString(16).padStart(64, "0")}`,
    status: 1,
    feeWei: gas * feePerGas,
    quotaReservedWei: quota,
  };
}

function dryCycle(
  cycle: number,
  branch: MeasureBranch,
  warmth: MeasureWarmth,
): { measurement: CycleMeasurement; transactions: MeasurementTransaction[] } {
  const price = 1_000_000_000n;
  const gas =
    branch === "sponsored"
      ? warmth === "cold"
        ? [21_000n, 155_000n, 345_000n, 90_000n]
        : [345_000n, 90_000n]
      : warmth === "cold"
        ? [21_000n, 60_000n, 48_000n, 310_000n, 80_000n]
        : [48_000n, 310_000n, 80_000n];
  const operations =
    branch === "sponsored"
      ? warmth === "cold"
        ? ["activate", "claim", "book", "cancel"]
        : ["book", "cancel"]
      : warmth === "cold"
        ? ["funderTopUp", "claimSelf", "approve", "bookSelf", "cancelSelf"]
        : ["approve", "bookSelf", "cancelSelf"];
  const transactions = gas.map((gasUsed, index) =>
    standardTransaction(
      cycle,
      branch,
      warmth,
      operations[index]!,
      branch === "sponsored" && operations[index] === "activate"
        ? "funder"
        : branch === "sponsored"
          ? "customer"
          : operations[index] === "funderTopUp"
            ? "funder"
            : "customer",
      gasUsed,
      price,
      branch === "sponsored" && operations[index] !== "activate"
        ? gasUsed * 2n * price
        : 0n,
    ),
  );
  const activationWei = branch === "sponsored" && warmth === "cold" ? 1n : 0n;
  const customerTransactions = transactions.filter(
    (transaction) => transaction.role === "customer",
  );
  const measurement: CycleMeasurement = {
    branch,
    warmth,
    cycle,
    systemFeeWei:
      transactions.reduce((sum, transaction) => sum + transaction.feeWei, 0n) +
      activationWei,
    quotaReservedWei: transactions.reduce(
      (sum, transaction) => sum + transaction.quotaReservedWei,
      0n,
    ),
    customerProsWei:
      branch === "sponsored"
        ? 0n
        : customerTransactions.reduce(
            (sum, transaction) => sum + transaction.feeWei,
            0n,
          ),
    customerTxCount: customerTransactions.length,
    customerSignatureCount:
      branch === "sponsored"
        ? warmth === "cold"
          ? 4
          : 3
        : warmth === "cold"
          ? 1
          : 0,
    failedTxCount: transactions.filter(
      (transaction) => transaction.status !== 1,
    ).length,
  };
  return { measurement, transactions };
}

export function buildDryRunMeasurement(
  cycles: number,
  mode: "sponsored" | "self" | "both",
  warmth: MeasureWarmth,
): MeasurementRun {
  const branches: MeasureBranch[] =
    mode === "both" ? ["sponsored", "self"] : [mode];
  const generated = branches.flatMap((branch) =>
    Array.from({ length: cycles }, (_, index) =>
      dryCycle(index + 1, branch, warmth),
    ),
  );
  const cycleRows = generated.map((item) => item.measurement);

  return {
    dryRun: true,
    cycles: cycleRows,
    transactions: generated.flatMap((item) => item.transactions),
    summaries: summarizeMeasurements(cycleRows),
    conditionNotes: [
      "Mock gas figures only; no RPC calls or keys used.",
      "Self cold includes customer claim, approve, bookSelf, and cancelSelf transactions.",
      "Sponsored cold includes a relay activation transfer and claim, book, and cancel calls.",
      "Sponsored quota reservation uses gasLimit × maxFeePerGas and is not fee settlement.",
    ],
  };
}

export function toJsonSafe<T>(value: T): T {
  return JSON.parse(
    JSON.stringify(value, (_key, item: unknown) =>
      typeof item === "bigint" ? item.toString() : item,
    ),
  ) as T;
}

export function formatMeasurementMarkdown(run: MeasurementRun): string {
  const lines = [
    "# FairSlot measurement",
    "",
    `Dry run: ${run.dryRun ? "yes" : "no"}`,
    "",
    "Statistics use complete cycles only; incomplete cycles stay in the raw JSON with their errors.",
    "",
    "| Branch | Mode | Complete cycles | Incomplete | Median system fee (wei) | Min | Max | Median quota (wei) | Customer PROS (wei) | Customer tx | Signatures | Failures |",
    "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
  ];
  for (const item of run.summaries) {
    lines.push(
      `| ${item.branch} | ${item.warmth} | ${item.sampleCount} | ${item.incompleteCycleCount} | ${item.systemFeeWei.median} | ${item.systemFeeWei.minimum} | ${item.systemFeeWei.maximum} | ${item.quotaReservedWei.median} | ${item.customerProsWei.median} | ${item.customerTxCount.median} | ${item.customerSignatureCount.median} | ${item.failedTxCount.median} |`,
    );
  }
  lines.push(
    "",
    "## Conditions",
    "",
    ...run.conditionNotes.map((note) => `- ${note}`),
    "",
  );
  return lines.join("\n");
}
