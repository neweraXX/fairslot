import { keccak256, type Address, type Hex } from "viem";
import { config } from "../../config";

export interface FakeChainFaults {
  sponsorDeclined?: boolean;
  sponsorWillPayFalse?: boolean;
  applicationRevert?: boolean;
  timeoutReceipt?: boolean;
  bookedBeforeStart?: boolean;
  offerExpired?: boolean;
  voucherRelayError?: boolean;
  voucherDenied?: string;
  wrongBookedEmitter?: boolean;
}

export interface FakeBooking {
  state: number;
  owner: Address;
  shop: Address;
  resourceId: Hex;
  start: bigint;
  end: bigint;
  cancelBy: bigint;
  deposit: bigint;
  feeBps: number;
  rated?: boolean;
}

export interface FakeTx {
  hash: Hex;
  from: Address;
  to: Address;
  payer: Address;
  nonce: bigint;
  data: Hex;
  raw?: Hex;
  blockNumber: bigint;
  status: number;
  logs: Array<{ address: Address; topics: Hex[]; data: Hex; logIndex: Hex }>;
}

export const zero = "0x0000000000000000000000000000000000000000" as Address;
export const codeBook = "0x600160005260206000f3" as Hex;
export const codeToken = "0x600260005260206000f3" as Hex;
// The fake chain serves this code, so the pinned deployment hashes must describe it (mock/tests only).
Object.assign(config, { bookCodeHash: keccak256(codeBook), tokenCodeHash: keccak256(codeToken) });
export const gasUsed = 90_000n;
export const effectiveGasPrice = 1_000_000_000n;

export function asBigInt(value: unknown): bigint {
  return BigInt(String(value));
}

export function hex(value: bigint): Hex {
  return `0x${value.toString(16)}`;
}

export class FakeChainState {
  blockNumber = 100n;
  timestamp = BigInt(Math.floor(Date.now() / 1000));
  faults: FakeChainFaults = {};
  readonly pros = new Map<string, bigint>();
  sponsorLocked = 22n * 10n ** 18n;
  sponsorMaxGasPrice = 1_000_000_000n;
  sponsorWithdrawal = 0n;
  readonly tokens = new Map<string, bigint>();
  readonly allowances = new Map<string, bigint>();
  readonly permitNonces = new Map<string, bigint>();
  readonly used = new Set<string>();
  readonly slots = new Map<string, number>();
  readonly bookings = new Map<string, FakeBooking>();
  readonly transactions = new Map<string, FakeTx>();
  readonly snapshots = new Map<bigint, Map<string, bigint>>();
  readonly tokenSnapshots = new Map<bigint, Map<string, bigint>>();

  constructor() {
    this.setPros(config.targetedSponsor, 10n ** 20n);
    this.setPros(config.challengeSponsor, 10n ** 20n);
    this.saveSnapshot();
  }

  reset(): void {
    this.blockNumber = 100n;
    this.timestamp = BigInt(Math.floor(Date.now() / 1000));
    this.faults = {};
    this.sponsorLocked = 22n * 10n ** 18n;
    this.sponsorMaxGasPrice = 1_000_000_000n;
    this.sponsorWithdrawal = 0n;
    this.tokens.clear();
    this.allowances.clear();
    this.permitNonces.clear();
    this.used.clear();
    this.slots.clear();
    this.bookings.clear();
    this.transactions.clear();
    this.snapshots.clear();
    this.tokenSnapshots.clear();
    this.pros.clear();
    this.setPros(config.targetedSponsor, 10n ** 20n);
    this.setPros(config.challengeSponsor, 10n ** 20n);
    this.saveSnapshot();
  }

  fundSession(key: Address): void {
    this.setPros(key, this.balance(key) + 1n);
    this.saveSnapshot();
  }

  transactionsBy(address: string, block: bigint): FakeTx[] {
    return [...this.transactions.values()].filter(
      (tx) => tx.from.toLowerCase() === address.toLowerCase() && tx.blockNumber <= block,
    );
  }

  balance(address: string, tag?: unknown): bigint {
    if (tag && String(tag) !== "latest") {
      const snapshot = this.snapshots.get(BigInt(String(tag)));
      return snapshot?.get(address.toLowerCase()) ?? 0n;
    }
    return this.pros.get(address.toLowerCase()) ?? 0n;
  }

  setPros(address: string, amount: bigint): void {
    this.pros.set(address.toLowerCase(), amount);
  }

  allowance(owner: string, spender: string): bigint {
    return this.allowances.get(this.allowanceKey(owner, spender)) ?? 0n;
  }

  allowanceKey(owner: string, spender: string): string {
    return `${owner.toLowerCase()}:${spender.toLowerCase()}`;
  }

  saveSnapshot(): void {
    this.snapshots.set(this.blockNumber, new Map(this.pros));
    this.tokenSnapshots.set(this.blockNumber, new Map(this.tokens));
  }

  tokenBalanceAt(owner: string, tag: unknown): bigint {
    if (tag && String(tag) !== "latest") {
      const snapshot = this.tokenSnapshots.get(BigInt(String(tag)));
      return snapshot?.get(owner) ?? 0n;
    }
    return this.tokens.get(owner) ?? 0n;
  }

  nonce(address: string, tag: unknown): bigint {
    const requestedTag = String(tag);
    const block = requestedTag === "latest" || requestedTag === "pending"
      ? this.blockNumber
      : BigInt(requestedTag);
    return BigInt(this.transactionsBy(address, block).length);
  }

  code(address: string): Hex {
    if (address.toLowerCase() === config.book.toLowerCase()) return codeBook;
    if (address.toLowerCase() === config.token.toLowerCase()) return codeToken;
    return "0x";
  }
}
