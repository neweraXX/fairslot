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

test("ignores placeholder values in .env.example and test files, still flags real files", async () => {
  const fake = randomBytes(32).toString("hex");
  const clean = await scanSecrets({
    stdinText: `+++ b/relay/.env.example\n+RELAY_PRIVATE_KEY=0x${"0".repeat(63)}1\n+++ b/cli/x.test.ts\n+PRIVATE_KEY=0x${fake}\n`,
    gitFiles: [],
  });
  assert.deepEqual(clean.findings, []);
  const flagged = await scanSecrets({
    stdinText: `+++ b/cli/real.ts\n+PRIVATE_KEY=0x${fake}\n`,
    gitFiles: [],
  });
  assert.ok(flagged.findings.some((finding) => finding.includes("secret-like key assignment")));
  const tracked = await scanSecrets({ stdinText: "", gitFiles: ["relay/.env.example", "config/.env"] });
  assert.deepEqual(tracked.findings, ["config/.env: tracked environment file"]);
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

// Fixtures are assembled at runtime so this test file does not contain a real-looking local path.
const homePrefix = ["", "Users", ""].join("/");

test("detects a macOS home directory path in piped history", async () => {
  const line = `+bash ${homePrefix}alice${"/"}Desktop/tools/run.sh`;
  const result = await scanSecrets({ root: process.cwd(), stdinText: line, gitFiles: [] });
  assert.ok(result.findings.includes("history line 1: local filesystem path"));
});

test("detects a Linux home path and a Windows user path", async () => {
  const linux = `+cd ${["", "home", "bob", "project"].join("/")}`;
  const windows = `+cd C:${"\\"}Users${"\\"}carol${"\\"}project`;
  const result = await scanSecrets({
    root: process.cwd(),
    stdinText: `${linux}\n${windows}`,
    gitFiles: [],
  });
  assert.ok(result.findings.includes("history line 1: local filesystem path"));
  assert.ok(result.findings.includes("history line 2: local filesystem path"));
});

test("allows placeholder and container home paths", async () => {
  await withTempRoot(async (root) => {
    const text = [`${homePrefix}you/project`, `${homePrefix}example/app`, "/home/node/.npm"].join("\n");
    const result = await scanSecrets({ root, stdinText: text, gitFiles: [] });
    assert.ok(!result.findings.some((finding) => finding.includes("local filesystem path")));
  });
});

test("flags a local path inside a scanned source file", async () => {
  await withTempRoot(async (root) => {
    await writeFile(join(root, "notes.md"), `run ${homePrefix}dave/work/x.sh\n`);
    const result = await scanSecrets({ root, gitFiles: [] });
    assert.ok(result.findings.some((finding) => finding.endsWith("notes.md:line 1: local filesystem path")));
  });
});

test("ignores a local path in an untracked working file", async () => {
  await withTempRoot(async (root) => {
    await writeFile(join(root, "scratch.md"), `run ${homePrefix}erin/work/x.sh\n`);
    await writeFile(join(root, "README.md"), "clean\n");
    const result = await scanSecrets({ root, gitFiles: ["README.md"] });
    assert.ok(!result.findings.some((finding) => finding.includes("local filesystem path")));
  });
});
