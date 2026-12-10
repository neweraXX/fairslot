import { readFile, mkdir, writeFile } from "node:fs/promises";
const entries = [
  ["FairSlotBook", "out/FairSlotBook.sol/FairSlotBook.json"],
  ["FairSlotToken", "out/FairSlotToken.sol/FairSlotToken.json"],
];
await mkdir("sdk/abi", { recursive: true });
for (const [name, path] of entries) {
  const artifact = JSON.parse(await readFile(path, "utf8"));
  await writeFile(
    `sdk/abi/${name}.json`,
    `${JSON.stringify(artifact.abi, null, 2)}\n`,
  );
}
