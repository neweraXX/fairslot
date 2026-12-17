import { hashTypedData, hexToBytes, keccak256, type Address, type Hex } from "viem";

export interface Voucher {
  sender: Address;
  txNonce: bigint;
  gasLimit: bigint;
  maxFeePerGas: bigint;
  to: Address;
  dataHash: Hex;
  epoch: bigint;
}

export const voucherTypes = {
  Voucher: [
    { name: "sender", type: "address" },
    { name: "txNonce", type: "uint64" },
    { name: "gasLimit", type: "uint64" },
    { name: "maxFeePerGas", type: "uint256" },
    { name: "to", type: "address" },
    { name: "dataHash", type: "bytes32" },
    { name: "epoch", type: "uint64" },
  ],
} as const;

export function voucherDigest(chainId: number | bigint, sponsor: Address, voucher: Voucher): Hex {
  return hashTypedData({
    domain: { name: "FairSlotSponsor", version: "1", chainId, verifyingContract: sponsor },
    types: voucherTypes,
    primaryType: "Voucher",
    message: voucher,
  });
}

export function voucherForCall(sender: Address, txNonce: bigint, gasLimit: bigint,
  maxFeePerGas: bigint, to: Address, data: Hex, epoch: bigint): Voucher {
  return { sender, txNonce, gasLimit, maxFeePerGas, to, dataHash: keccak256(data), epoch };
}

export function payerDataFromSig(sig: Hex): Hex {
  if (!/^0x[0-9a-fA-F]{130}$/.test(sig) || hexToBytes(sig).length !== 65) {
    throw new Error("InvalidVoucherSignature");
  }
  return sig;
}
