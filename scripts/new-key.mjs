// Generates a fresh test key, writes it to the given file (mode 600) and prints ONLY the address.
// Usage: node scripts/new-key.mjs /keys/relay.key
import { writeFile, chmod } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { privateKeyToAccount } from "viem/accounts";

const out = process.argv[2];
if (!out) throw new Error("usage: node scripts/new-key.mjs <output file>");
const key = `0x${randomBytes(32).toString("hex")}`;
await writeFile(out, `${key}\n`, { mode: 0o600 });
await chmod(out, 0o600);
console.log(`address: ${privateKeyToAccount(key).address}`);
console.log(`key written to ${out} (not printed)`);
