import {
  decodeFunctionData,
  encodeAbiParameters,
  keccak256,
  recoverAddress,
  type Abi,
  type Address,
  type Hex,
} from "viem";
import bookAbiJson from "@sdk/abi/FairSlotBook.json" with { type: "json" };
import tokenAbiJson from "@sdk/abi/FairSlotToken.json" with { type: "json" };
import { config } from "../../../config";
import { digest53, parse53 } from "@sdk/tx53";
import { FakeChainCalls } from "./calls";
import { FakeTx, asBigInt, effectiveGasPrice, gasUsed, zero } from "../state";
import { buildEventLog } from "../logs";

const bookAbi = bookAbiJson as Abi;
const tokenAbi = tokenAbiJson as Abi;

export class FakeChainTransactions extends FakeChainCalls {
  // Move sUSD between two fake accounts (the Book contract is an account too).
  protected moveTokens(from: string, to: string, amount: bigint): void {
    const balanceOf = (account: string) => this.tokens.get(account.toLowerCase()) ?? 0n;
    this.tokens.set(from.toLowerCase(), balanceOf(from) - amount);
    this.tokens.set(to.toLowerCase(), balanceOf(to) + amount);
  }

  async send(raw: Hex): Promise<Hex> {
    const tx = parse53(raw, BigInt(config.chainId));
    const from = await recoverAddress({
      hash: digest53(tx),
      signature: { r: tx.r, s: tx.s, yParity: tx.yParity },
    });
    const hash = keccak256(raw);
    const toToken = tx.to?.toLowerCase() === config.token.toLowerCase();
    const decoded = decodeFunctionData({
      abi: toToken ? tokenAbi : bookAbi,
      data: tx.data,
    } as never);
    this.blockNumber += 1n;
    this.timestamp += 2n;
    const logs: FakeTx["logs"] = [];
    const status = this.faults.sponsorDeclined || this.faults.applicationRevert ? 0 : 1;
    if (status === 1 && toToken) {
      this.applyTokenCall(decoded.functionName, decoded.args as unknown[], logs);
    } else if (status === 1) {
      this.applyBookCall(decoded.functionName, decoded.args as unknown[], logs);
    }
    if (this.faults.sponsorDeclined) {
      this.setPros(from, this.balance(from) - gasUsed * effectiveGasPrice);
    }
    const fakeTx: FakeTx = {
      hash,
      from,
      to: tx.to ?? config.book,
      payer: tx.payer,
      nonce: tx.nonce,
      data: tx.data,
      raw,
      blockNumber: this.blockNumber,
      status,
      logs: this.faults.wrongBookedEmitter
        ? logs.map((log) => log.address === config.book
            ? { ...log, address: config.token }
            : log)
        : logs,
    };
    this.transactions.set(hash.toLowerCase(), fakeTx);
    this.saveSnapshot();
    return hash;
  }

  private applyTokenCall(
    name: string,
    args: unknown[],
    logs: FakeTx["logs"],
  ): void {
    if (name !== "claimFor") throw new Error(`UnsupportedTokenWrite:${name}`);
    const owner = String(args[0]) as Address;
    const nonce = asBigInt(args[2]);
    this.used.add(`token:${owner.toLowerCase()}:${nonce}`);
    this.used.add(`claimed:${owner.toLowerCase()}`);
    this.tokens.set(
      owner.toLowerCase(),
      (this.tokens.get(owner.toLowerCase()) ?? 0n) + 50_000_000n,
    );
    logs.push(buildEventLog(tokenAbi, "Transfer", {
      from: zero,
      to: owner,
      value: 50_000_000n,
    }));
  }

  private applyBookCall(
    name: string,
    args: unknown[],
    logs: FakeTx["logs"],
  ): void {
    if (name === "book") return this.applyBook(args, logs);
    if (name === "cancel") return this.applyCancel(args, logs);
    if (name === "rate") return this.applyRate(args, logs);
    throw new Error(`UnsupportedBookWrite:${name}`);
  }

  private applyBook(args: unknown[], logs: FakeTx["logs"]): void {
    const offer = args[0] as Record<string, unknown>;
    const intent = args[2] as Record<string, unknown>;
    const permit = args[4] as Record<string, unknown>;
    const owner = String(intent.owner) as Address;
    const resourceId = String(offer.resourceId) as Hex;
    const start = asBigInt(offer.start);
    const slot = keccak256(encodeAbiParameters(
      [{ type: "address" }, { type: "bytes32" }, { type: "uint64" }],
      [String(offer.shop) as Address, resourceId, start],
    )).toLowerCase();
    if (this.faults.bookedBeforeStart) this.slots.set(slot, 1);
    if (this.slots.get(slot) !== undefined && this.slots.get(slot) !== 0) {
      throw new Error("SlotTaken");
    }
    const deposit = asBigInt(offer.deposit);
    if (Boolean(permit.use)) {
      this.allowances.set(this.allowanceKey(owner, config.book), asBigInt(permit.value));
    }
    if (this.allowance(owner, config.book) < deposit) throw new Error("InsufficientAllowance");
    const balance = this.tokens.get(owner.toLowerCase()) ?? 0n;
    if (balance < deposit) throw new Error("InsufficientBalance");
    this.moveTokens(owner, config.book, deposit);
    this.allowances.set(this.allowanceKey(owner, config.book), this.allowance(owner, config.book) - deposit);
    this.slots.set(slot, 1);
    const nonce = asBigInt(intent.nonce);
    this.used.add(`${owner.toLowerCase()}:${nonce}`);
    const bookingId = keccak256(encodeAbiParameters(
      [
        { type: "uint256" },
        { type: "address" },
        { type: "address" },
        { type: "uint256" },
      ],
      [BigInt(config.chainId), config.book, owner, nonce],
    ));
    const booking = {
      state: 1,
      owner,
      shop: String(offer.shop) as Address,
      resourceId,
      start,
      end: asBigInt(offer.end),
      cancelBy: asBigInt(offer.cancelBy),
      deposit,
      feeBps: Number(offer.feeBps),
    };
    this.bookings.set(bookingId.toLowerCase(), booking);
    logs.push(buildEventLog(tokenAbi, "Transfer", {
      from: owner,
      to: config.book,
      value: deposit,
    }));
    logs.push(buildEventLog(bookAbi, "Booked", {
      bookingId,
      ...booking,
      executor: String(intent.executor) as Address,
    }));
  }

  private applyCancel(args: unknown[], logs: FakeTx["logs"]): void {
    const action = args[0] as Record<string, unknown>;
    const bookingId = String(action.bookingId).toLowerCase();
    const booking = this.bookings.get(bookingId);
    if (!booking || booking.state !== 1) throw new Error("WrongState");
    if (this.timestamp >= booking.cancelBy) throw new Error("TooLate");
    booking.state = 2;
    this.moveTokens(config.book, booking.owner, booking.deposit);
    logs.push(buildEventLog(tokenAbi, "Transfer", {
      from: config.book,
      to: booking.owner,
      value: booking.deposit,
    }));
    logs.push(buildEventLog(bookAbi, "CustomerCancelled", {
      bookingId,
      owner: booking.owner,
    }));
  }

  private applyRate(args: unknown[], logs: FakeTx["logs"]): void {
    const action = args[0] as Record<string, unknown>;
    const bookingId = String(action.bookingId).toLowerCase();
    const booking = this.bookings.get(bookingId);
    if (!booking) throw new Error("WrongState");
    if (booking.rated) throw new Error("AlreadyRated");
    const shopCancelled = booking.state === 3;
    if (!shopCancelled && booking.state !== 1 && booking.state !== 4) throw new Error("WrongState");
    if (!shopCancelled && this.timestamp < booking.end) throw new Error("TooEarly");
    const stars = Number(action.stars);
    if (stars < 1 || stars > 5) throw new Error("BadStars");
    booking.rated = true;
    this.used.add(`${booking.owner.toLowerCase()}:${action.nonce}`);
    logs.push(buildEventLog(bookAbi, "Rated", {
      bookingId, shop: booking.shop, owner: booking.owner, stars,
      commentHash: action.commentHash, shopCancelled,
    }));
  }
}
