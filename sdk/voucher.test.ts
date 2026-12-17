import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeAbiParameters, encodeFunctionData, keccak256, type Address, type Hex } from "viem";
import sponsorAbi from "./abi/FairSlotVoucherSponsor.json" with { type: "json" };
import { payerDataFromSig, voucherDigest, voucherForCall } from "./voucher.js";

const sponsor = "0x8971c1e3fe62b68c54928eff8f89d81b37f462e3" as Address;
const sender = "0x1111111111111111111111111111111111111111" as Address;
const book = "0x2222222222222222222222222222222222222222" as Address;

test("voucher digest matches the Solidity voucherDigest ABI encoding", () => {
  const voucher = voucherForCall(sender, 7n, 410_000n, 1_000_000_000n, book, "0x12345678", 3n);
  const typeHash = keccak256(new TextEncoder().encode(
    "Voucher(address sender,uint64 txNonce,uint64 gasLimit,uint256 maxFeePerGas," +
    "address to,bytes32 dataHash,uint64 epoch)",
  ));
  const structHash = keccak256(encodeAbiParameters([
    { type: "bytes32" }, { type: "address" }, { type: "uint64" }, { type: "uint64" },
    { type: "uint256" }, { type: "address" }, { type: "bytes32" }, { type: "uint64" },
  ], [typeHash, voucher.sender, voucher.txNonce, voucher.gasLimit,
    voucher.maxFeePerGas, voucher.to, voucher.dataHash, voucher.epoch]));
  const domainHash = keccak256(encodeAbiParameters([
    { type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" },
    { type: "uint256" }, { type: "address" },
  ], [keccak256(new TextEncoder().encode(
    "EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)",
  )), keccak256(new TextEncoder().encode("FairSlotSponsor")),
  keccak256(new TextEncoder().encode("1")), 688689n, sponsor]));
  const expected = keccak256(`0x1901${domainHash.slice(2)}${structHash.slice(2)}`);
  assert.equal(voucherDigest(688689, sponsor, voucher), expected);
  assert.ok(encodeFunctionData({ abi: sponsorAbi, functionName: "voucherDigest", args: [
    voucher.sender, voucher.txNonce, voucher.gasLimit, voucher.maxFeePerGas,
    voucher.to, voucher.dataHash, voucher.epoch,
  ] }).startsWith("0x"));
});

test("payerData requires exactly one 65 byte signature", () => {
  const sig = `0x${"ab".repeat(65)}` as Hex;
  assert.equal(payerDataFromSig(sig), sig);
  assert.throws(() => payerDataFromSig("0x12"), /InvalidVoucherSignature/);
});
