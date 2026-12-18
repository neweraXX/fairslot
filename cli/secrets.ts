import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { execFileSync } from "node:child_process";

const assignmentPattern =
  /(?:PRIVATE_KEY|MNEMONIC)\s*[:=]\s*["']?(?!YOUR_|<|\$\{)[0-9a-z][0-9a-z]{19,}/i;
const quotedMnemonicPattern =
  /\bMNEMONIC\s*[:=]\s*["'](?!YOUR_|<|\$\{)[^"']{20,}["']/i;
const trackedEnvPattern = /(?:^|\/)\.env(?:\.[^/]*)?$/i;
// Template and test files hold placeholder or randomly generated values, never real keys.
const placeholderFilePattern = /(?:\.example$|\.sample$|\.test\.[cm]?[jt]sx?$|\.t\.sol$|(?:^|\/)test\/)/i;

/** Blanks the lines of a `git log -p` stream that belong to template or test files (keeps line numbers). */
function withoutPlaceholderFiles(text: string): string {
  let skip = false;
  return text.split(/\r?\n/).map((line) => {
    const header = line.match(/^\+\+\+ b\/(.+)$/) ?? line.match(/^diff --git a\/.+ b\/(.+)$/);
    if (header) skip = placeholderFilePattern.test(header[1]!);
    return skip ? "" : line;
  }).join("\n");
}
// Absolute paths into someone's home directory reveal the account name and folder layout.
// Placeholder owners that are safe to publish (containers, docs) are allowed.
const localPathPattern =
  /(?:\/Users\/|\/home\/|[A-Za-z]:\\Users\\)([A-Za-z0-9._-]+)[/\\]/;
const harmlessPathOwners = new Set([
  "you", "user", "your-name", "username", "example", "runner", "node", "pwuser", "me",
]);

export interface SecretScanResult {
  findings: string[];
  notices: string[];
}

export interface SecretScanOptions {
  root?: string;
  stdinText?: string;
  scanHistory?: boolean;
  keyFile?: string;
  gitFiles?: string[] | null;
}

async function listSourceFiles(root: string): Promise<string[]> {
  const files: string[] = [];
  // `_ref` and `_tasks` hold local build scaffolding, `shots` screenshots, `.home` tool caches:
  // none of them is ever committed, so they are not part of what gets published.
  const excluded = new Set([
    ".git", "node_modules", "dist", ".drun", "_ref", "_tasks", "shots", ".home",
  ]);

  async function walk(directory: string): Promise<void> {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (excluded.has(entry.name)) continue;
      const path = resolve(directory, entry.name);
      if (entry.isDirectory()) {
        await walk(path);
      } else if (
        !entry.name.endsWith(".lock") &&
        !entry.name.endsWith(".env") &&
        !entry.name.startsWith(".env")
      ) {
        files.push(path);
      }
    }
  }

  await walk(root);
  return files;
}

function exactHexValues(text: string): string[] {
  return [...text.matchAll(/(?:0x)?([0-9a-f]{64})/gi)].map((match) =>
    match[1]!.toLowerCase(),
  );
}

function lineNumbers(
  text: string,
  predicate: (line: string) => boolean,
): number[] {
  return text
    .split(/\r?\n/)
    .flatMap((line, index) => (predicate(line) ? [index + 1] : []));
}

function findSecretAssignments(text: string): string[] {
  return lineNumbers(text, (line) => {
    // forge-std ships this public mnemonic as a deterministic test fixture.
    const knownFoundryMnemonic =
      /\bmnemonic\s*=\s*["']test(?:\s+test){10}\s+junk["']/i.test(line);
    return (
      !knownFoundryMnemonic &&
      (assignmentPattern.test(line) || quotedMnemonicPattern.test(line))
    );
  }).map((line) => `line ${line}: secret-like key assignment`);
}

function findLocalPaths(text: string): string[] {
  return lineNumbers(text, (line) => {
    const match = line.match(localPathPattern);
    return match !== null && !harmlessPathOwners.has(match[1]!.toLowerCase());
  }).map((line) => `line ${line}: local filesystem path`);
}

function findTrackedEnvironmentFiles(text: string): string[] {
  const paths = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\+\+\+ b\/(.+)$/);
    if (match && trackedEnvPattern.test(match[1]!) && !placeholderFilePattern.test(match[1]!)) {
      paths.add(match[1]!);
    }
  }
  return [...paths].map((path) => `${path}: tracked environment file`);
}

function findExactKeyMatches(text: string, keys: readonly string[]): string[] {
  const findings: string[] = [];
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (keys.some((key) => line.toLowerCase().includes(key))) {
      findings.push(`line ${index + 1}: exact key-file match`);
    }
  }
  return findings;
}

function readGitTrackedFiles(): string[] | null {
  try {
    return execFileSync("git", ["ls-files", "--cached", "-z"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    })
      .split("\0")
      .filter(Boolean);
  } catch {
    return null;
  }
}

export async function scanSecrets(
  options: SecretScanOptions = {},
): Promise<SecretScanResult> {
  const root = resolve(options.root ?? ".");
  const findings: string[] = [];
  const notices: string[] = [];
  let keys: string[] = [];

  if (options.keyFile) {
    const keyPath = resolve(root, options.keyFile);
    if (keyPath !== root && !keyPath.startsWith(`${root}/`)) {
      findings.push(
        "KEYS_FILE is outside the scanned worktree; exact comparison skipped.",
      );
    } else {
      keys = exactHexValues(await readFile(keyPath, "utf8"));
    }
  }

  const trackedFiles =
    options.gitFiles === undefined ? readGitTrackedFiles() : options.gitFiles;
  // Untracked working files never reach the public repo, so the personal-path rule only
  // applies to tracked files. With no Git data (null or empty list) every file is checked.
  const trackedSet =
    trackedFiles && trackedFiles.length > 0 ? new Set(trackedFiles) : null;

  for (const path of await listSourceFiles(root)) {
    const contents = await readFile(path, "utf8").catch(() => "");
    const relativePath = path.slice(root.length + 1);
    findings.push(
      ...findSecretAssignments(contents).map(
        (item) => `${relativePath}:${item}`,
      ),
    );
    findings.push(
      ...findExactKeyMatches(contents, keys).map(
        (item) => `${relativePath}:${item}`,
      ),
    );
    if (trackedSet === null || trackedSet.has(relativePath)) {
      findings.push(
        ...findLocalPaths(contents).map((item) => `${relativePath}:${item}`),
      );
    }
  }

  if (trackedFiles === null) {
    notices.push("Git metadata unavailable; tracked .env check skipped.");
  } else {
    findings.push(
      ...trackedFiles
        .filter((path) => trackedEnvPattern.test(path) && !placeholderFilePattern.test(path))
        .map((path) => `${path}: tracked environment file`),
    );
  }

  if (options.stdinText !== undefined) {
    findings.push(
      ...findSecretAssignments(withoutPlaceholderFiles(options.stdinText)).map(
        (item) => `history ${item}`,
      ),
    );
    findings.push(
      ...findLocalPaths(options.stdinText).map((item) => `history ${item}`),
    );
    findings.push(
      ...findTrackedEnvironmentFiles(options.stdinText).map(
        (item) => `history ${item}`,
      ),
    );
    findings.push(
      ...findExactKeyMatches(options.stdinText, keys).map(
        (item) => `history ${item}`,
      ),
    );
  } else if (options.scanHistory) {
    findings.push(
      "History scan requires --stdin so host Git output can be piped safely.",
    );
  }

  return { findings: [...new Set(findings)], notices };
}
