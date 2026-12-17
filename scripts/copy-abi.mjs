import { readFile, mkdir, writeFile } from "node:fs/promises";
const entries = [
  ["FairSlotBook", "out/FairSlotBook.sol/FairSlotBook.json"],
  ["FairSlotToken", "out/FairSlotToken.sol/FairSlotToken.json"],
  ["FairSlotVoucherSponsor", "out/FairSlotVoucherSponsor.sol/FairSlotVoucherSponsor.json"],
];
await mkdir("sdk/abi", { recursive: true });
for (const [name, path] of entries) {
  const artifact = JSON.parse(await readFile(path, "utf8"));
  const abi = name === "FairSlotVoucherSponsor"
    ? artifact.abi.filter((item) => item.type === "function" &&
        ["voucherDigest", "willPay", "gasCap", "currentEpoch"].includes(item.name))
    : artifact.abi;
  await writeFile(
    `sdk/abi/${name}.json`,
    `${JSON.stringify(abi, null, 2)}\n`,
  );
}
