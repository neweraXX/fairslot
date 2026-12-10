import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import test from "node:test";
import { scanSecrets } from "./secrets.js";

async function withTempRoot<T>(run: (root: string) => Promise<T>): Promise<T> {
  const root = await mkdtemp(join(process.cwd(), ".tmp-secrets-test-"));
  try {
    return await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test("detects a fake private-key assignment in piped history", async () => {
  const fake = randomBytes(32).toString("hex");
  const result = await scanSecrets({
    root: process.cwd(),
    stdinText: `+PRIVATE_KEY=0x${fake}`,
    gitFiles: [],
  });
  assert.ok(
    result.findings.some((finding) => finding.includes("history line 1")),
  );
  assert.ok(!result.findings.some((finding) => finding.includes(fake)));
});

test("detects a fake mnemonic assignment in piped history", async () => {
  const phrase = `${randomBytes(8).toString("hex")} ${"word ".repeat(8)}`;
  const result = await scanSecrets({
    stdinText: `+mnemonic: "${phrase}"`,
    gitFiles: [],
  });
  assert.ok(
    result.findings.some((finding) => finding.includes("history line 1")),
  );
});

test("does not report a transaction hash as a private key", async () => {
  const txHash = `0x${randomBytes(32).toString("hex")}`;
  const result = await scanSecrets({
    stdinText: `+txHash = "${txHash}"`,
    gitFiles: [],
  });
  assert.deepEqual(result.findings, []);
});

test("ignores documented placeholder key assignments", async () => {
  const result = await scanSecrets({
    stdinText: "+PRIVATE_KEY=YOUR_TEST_KEY_HERE",
    gitFiles: [],
  });
  assert.deepEqual(result.findings, []);
});

test("finds tracked .env paths in piped Git history", async () => {
  const result = await scanSecrets({
    stdinText: "+++ b/config/.env.production\n",
    gitFiles: [],
  });
  assert.ok(
    result.findings.some((finding) =>
      finding.includes("tracked environment file"),
    ),
  );
});

test("matches only exact values from a worktree KEYS_FILE", async () => {
  await withTempRoot(async (root) => {
    const key = randomBytes(32).toString("hex");
    await writeFile(join(root, "keys.txt"), `${key}\n`);
    await writeFile(
      join(root, "tx.json"),
      JSON.stringify({ txHash: `0x${"ab".repeat(32)}` }),
    );
    await writeFile(join(root, "source.ts"), `const value = "0x${key}";\n`);
    const result = await scanSecrets({
      root,
      keyFile: "keys.txt",
      gitFiles: [],
    });
    assert.ok(
      result.findings.some((finding) => finding.includes("source.ts:line 1")),
    );
    assert.ok(!result.findings.some((finding) => finding.includes("tx.json")));
    assert.ok(!result.findings.some((finding) => finding.includes(key)));
  });
});

test("reports unavailable Git metadata without claiming history was clean", async () => {
  const result = await scanSecrets({
    root: process.cwd(),
    scanHistory: true,
    gitFiles: null,
  });
  assert.ok(
    result.findings.some((finding) => finding.includes("requires --stdin")),
  );
  assert.ok(
    result.notices.some((notice) =>
      notice.includes("Git metadata unavailable"),
    ),
  );
});

test("deduplicates repeated key findings", async () => {
  const result = await scanSecrets({
    stdinText: "+PRIVATE_KEY=0x" + randomBytes(32).toString("hex") + "\n",
    gitFiles: [],
  });
  assert.equal(new Set(result.findings).size, result.findings.length);
});
