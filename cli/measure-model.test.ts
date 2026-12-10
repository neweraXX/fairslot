import assert from "node:assert/strict";
import test from "node:test";
import {
  buildDryRunMeasurement,
  formatMeasurementMarkdown,
  summarizeMeasurements,
  toJsonSafe,
  type CycleMeasurement,
} from "./measure-model.js";

function row(overrides: Partial<CycleMeasurement> = {}): CycleMeasurement {
  return {
    branch: "sponsored",
    warmth: "cold",
    cycle: 1,
    systemFeeWei: 10n,
    quotaReservedWei: 20n,
    customerProsWei: 0n,
    customerTxCount: 3,
    customerSignatureCount: 4,
    failedTxCount: 0,
    ...overrides,
  };
}

test("dry run builds sponsored and self samples for every cycle", () => {
  const run = buildDryRunMeasurement(3, "both", "cold");
  assert.equal(run.cycles.length, 6);
  assert.equal(run.transactions.length, 27);
  assert.equal(run.summaries.length, 2);
});

test("dry run cold sponsored path counts activation and app transactions", () => {
  const run = buildDryRunMeasurement(1, "sponsored", "cold");
  assert.equal(run.transactions.length, 4);
  assert.equal(run.cycles[0]!.customerTxCount, 3);
  assert.equal(run.cycles[0]!.customerSignatureCount, 4);
  assert.equal(run.cycles[0]!.customerProsWei, 0n);
});

test("dry run sponsored quota uses the max-fee reservation field", () => {
  const run = buildDryRunMeasurement(1, "sponsored", "cold");
  const expected = (155_000n + 345_000n + 90_000n) * 2_000_000_000n;
  assert.equal(run.cycles[0]!.quotaReservedWei, expected);
});

test("dry run adds the one-wei activation value to system cost", () => {
  const run = buildDryRunMeasurement(1, "sponsored", "cold");
  const fees = run.transactions.reduce(
    (sum, transaction) => sum + transaction.feeWei,
    0n,
  );
  assert.equal(run.cycles[0]!.systemFeeWei, fees + 1n);
});

test("dry run self cold path records customer gas and setup signature", () => {
  const run = buildDryRunMeasurement(1, "self", "cold");
  assert.equal(run.transactions.length, 5);
  assert.equal(run.cycles[0]!.customerTxCount, 4);
  assert.equal(run.cycles[0]!.customerSignatureCount, 1);
  assert.equal(run.cycles[0]!.quotaReservedWei, 0n);
  assert.ok(run.cycles[0]!.customerProsWei > 0n);
});

test("dry run warm mode omits claim and activation setup", () => {
  const run = buildDryRunMeasurement(1, "sponsored", "warm");
  assert.deepEqual(
    run.transactions.map((item) => item.operation),
    ["book", "cancel"],
  );
  assert.equal(run.cycles[0]!.customerSignatureCount, 3);
});

test("summaries group cold and warm scenarios separately", () => {
  const summaries = summarizeMeasurements([
    row({ warmth: "cold", systemFeeWei: 100n }),
    row({ warmth: "warm", systemFeeWei: 50n }),
  ]);
  assert.deepEqual(
    summaries.map((item) => item.warmth),
    ["cold", "warm"],
  );
  assert.equal(summaries[0]!.systemFeeWei.median, 100n);
  assert.equal(summaries[1]!.systemFeeWei.median, 50n);
});

test("summary uses the middle sample as median for odd sample count", () => {
  const values = [10n, 3n, 7n].map((systemFeeWei, cycle) =>
    row({ systemFeeWei, cycle }),
  );
  const [summary] = summarizeMeasurements(values);
  assert.equal(summary!.systemFeeWei.median, 7n);
  assert.equal(summary!.systemFeeWei.minimum, 3n);
  assert.equal(summary!.systemFeeWei.maximum, 10n);
});

test("summary averages the two middle values for even sample count", () => {
  const values = [2n, 8n, 4n, 10n].map((systemFeeWei, cycle) =>
    row({ systemFeeWei, cycle }),
  );
  const [summary] = summarizeMeasurements(values);
  assert.equal(summary!.systemFeeWei.median, 6n);
});

test("summary computes numeric medians and error counts", () => {
  const values = [1, 2, 3].map((failedTxCount, cycle) =>
    row({
      cycle,
      customerTxCount: cycle + 2,
      customerSignatureCount: cycle + 1,
      failedTxCount,
    }),
  );
  const [summary] = summarizeMeasurements(values);
  assert.equal(summary!.customerTxCount.median, 3);
  assert.equal(summary!.customerSignatureCount.median, 2);
  assert.equal(summary!.failedTxCount.median, 2);
});

test("JSON output serializes big integers as decimal strings", () => {
  const result = toJsonSafe({ feeWei: 1_000_000_000_000_000_000n });
  assert.deepEqual(result, { feeWei: "1000000000000000000" });
});

test("Markdown report contains branch metrics and condition notes", () => {
  const run = buildDryRunMeasurement(1, "both", "warm");
  const markdown = formatMeasurementMarkdown(run);
  assert.match(markdown, /sponsored \| warm/);
  assert.match(markdown, /self \| warm/);
  assert.match(markdown, /Mock gas figures only/);
});
