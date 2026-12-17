import {
  decodeFunctionData,
  encodeFunctionResult,
  parseAbi,
  toFunctionSelector,
  type Abi,
  type Hex,
} from "viem";
import bookAbiJson from "@sdk/abi/FairSlotBook.json" with { type: "json" };
import tokenAbiJson from "@sdk/abi/FairSlotToken.json" with { type: "json" };
import { config } from "../../../config";
import { FakeChainState } from "../state";

const bookAbi = bookAbiJson as Abi;
const tokenAbi = tokenAbiJson as Abi;
const registryAbi = parseAbi([
  "function lockedBalanceOf(address) view returns (uint256)",
  "function maxGasPriceOf(address) view returns (uint256)",
  "function withdrawalOf(address) view returns (uint256,uint256)",
]);
const gasCapAbi = parseAbi(["function gasCap(bytes4) view returns (uint64)"]);

export class FakeChainCalls extends FakeChainState {
  call(request: Record<string, unknown>, blockTag: unknown): Hex {
    const to = String(request.to).toLowerCase();
    const data = String(request.data ?? "0x") as Hex;
    if (to === config.sponsorRegistry.toLowerCase()) {
      const decoded = decodeFunctionData({ abi: registryAbi, data });
      if (decoded.functionName === "withdrawalOf") {
        return encodeFunctionResult({ abi: registryAbi, functionName: "withdrawalOf",
          result: [this.sponsorWithdrawal, 0n] });
      }
      return encodeFunctionResult({ abi: registryAbi, functionName: decoded.functionName,
        result: decoded.functionName === "lockedBalanceOf" ? this.sponsorLocked : this.sponsorMaxGasPrice });
    }
    if (config.voucherSponsor && to === config.voucherSponsor.toLowerCase() &&
      data.slice(0, 10).toLowerCase() === toFunctionSelector(gasCapAbi[0]).toLowerCase()) {
      return encodeFunctionResult({ abi: gasCapAbi, functionName: "gasCap", result: 500_000n });
    }
    if (this.isSponsorCheck(to, data)) {
      return this.faults.sponsorWillPayFalse
        ? `0x${"0".repeat(64)}`
        : `0x${"0".repeat(63)}1`;
    }
    const abi = to === config.book.toLowerCase() ? bookAbi : tokenAbi;
    const decoded = decodeFunctionData({ abi, data } as never);
    const args = decoded.args as unknown[];
    if (["book", "cancel", "rate", "claimFor"].includes(decoded.functionName)) {
      return "0x";
    }
    return to === config.book.toLowerCase()
      ? this.bookRead(decoded.functionName, args)
      : this.tokenRead(decoded.functionName, args, blockTag);
  }

  private isSponsorCheck(to: string, data: Hex): boolean {
    return (to === config.targetedSponsor.toLowerCase() ||
      (config.voucherSponsor !== undefined && to === config.voucherSponsor.toLowerCase())) &&
      data.startsWith("0x1e0cf379");
  }

  private bookRead(name: string, args: unknown[]): Hex {
    let value: unknown;
    if (name === "slotState") {
      value = BigInt(this.slots.get(String(args[0]).toLowerCase()) ?? 0);
    } else if (name === "usedNonce") {
      value = this.used.has(`${String(args[0]).toLowerCase()}:${args[1]}`);
    } else if (name === "bookings") {
      value = this.bookingTuple(String(args[0]));
    } else if (name === "nonces") {
      value = 0n;
    } else {
      throw new Error(`UnsupportedBookRead:${name}`);
    }
    return encodeFunctionResult({
      abi: bookAbi,
      functionName: name as never,
      result: value as never,
    });
  }

  private tokenRead(name: string, args: unknown[], blockTag: unknown): Hex {
    const owner = String(args[0]).toLowerCase();
    let value: unknown;
    if (name === "balanceOf") {
      value = this.tokenBalanceAt(owner, blockTag);
    } else if (name === "allowance") {
      value = this.allowance(owner, String(args[1]));
    } else if (name === "nonces") {
      value = this.permitNonces.get(owner) ?? 0n;
    } else if (name === "usedNonce") {
      value = this.used.has(`token:${owner}:${args[1]}`);
    } else if (name === "claimed") {
      value = this.used.has(`claimed:${owner}`);
    } else {
      throw new Error(`UnsupportedTokenRead:${name}`);
    }
    return encodeFunctionResult({
      abi: tokenAbi,
      functionName: name as never,
      result: value as never,
    });
  }

  bookingTuple(id: string): unknown[] {
    const row = this.bookings.get(id.toLowerCase());
    if (!row) {
      const zeroAddress = "0x0000000000000000000000000000000000000000";
      const zeroBytes32 = `0x${"00".repeat(32)}`;
      return [0, zeroAddress, zeroAddress, zeroBytes32, 0, 0, 0, 0, 0, false];
    }
    return [
      row.state,
      row.owner,
      row.shop,
      row.resourceId,
      row.start,
      row.end,
      row.cancelBy,
      row.deposit,
      row.feeBps,
      Boolean(row.rated),
    ];
  }
}
