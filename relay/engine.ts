import { randomBytes } from "node:crypto";
import { appendFile, mkdir, open, readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { verifyTypedData, type Address, type Hex } from "viem";
import { domainRelay } from "../sdk/typed.js";

export interface Challenge {
  k: Address;
  nonce: Hex;
  expiry: bigint;
  chainId: number;
}

export type RelayRowState = "prepared" | "broadcast" | "confirmed" | "unknown";

export interface LedgerRow {
  k: Address;
  challenge: Challenge;
  rawTx: Hex;
  hash: Hex;
  nonce: string;
  maxFeeWei: string;
  createdAt: number;
  state: RelayRowState;
}

export interface PreparedTransfer {
  rawTx: Hex;
  hash: Hex;
  nonce: bigint;
  maxFeeWei: bigint;
}

export interface RelayAdapter {
  prepareOneWei(k: Address): Promise<PreparedTransfer>;
  broadcast(row: LedgerRow): Promise<void>;
  reconcile(row: LedgerRow): Promise<"confirmed" | "pending" | "unknown">;
  balance(): Promise<bigint>;
}

const challengeTypes = {
  Challenge: [
    { name: "k", type: "address" },
    { name: "nonce", type: "bytes32" },
    { name: "expiry", type: "uint64" },
  ],
} as const;

const challengeLifetimeSeconds = 5n * 60n;
const dailyWindowMilliseconds = 24 * 60 * 60 * 1000;

export class RelayEngine {
  private readonly usedNonces = new Set<string>();
  private readonly rowsByKey = new Map<string, LedgerRow>();
  private readonly activationsByKey = new Map<string, Promise<LedgerRow>>();
  private readonly outstandingChallenges = new Map<string, Challenge>();
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly ledgerPath: string,
    private readonly chainId: number,
    private readonly adapter: RelayAdapter,
    private readonly minimumBalanceWei: bigint,
    private readonly dailyBudgetWei: bigint,
    private readonly now: () => number = Date.now,
  ) {}

  async load(): Promise<void> {
    await mkdir(dirname(resolve(this.ledgerPath)), { recursive: true });
    await this.readLedger();
    await this.reconcilePendingRows();
  }

  challenge(k: Address): Challenge {
    const challenge: Challenge = {
      k,
      nonce: `0x${randomBytes(32).toString("hex")}` as Hex,
      expiry: BigInt(Math.floor(this.now() / 1000)) + challengeLifetimeSeconds,
      chainId: this.chainId,
    };
    this.outstandingChallenges.set(challenge.nonce, challenge);
    return challenge;
  }

  async activate(challenge: Challenge, signature: Hex): Promise<LedgerRow> {
    const key = challenge.k.toLowerCase();
    const existing = this.rowsByKey.get(key);
    if (existing) {
      return existing;
    }
    const pending = this.activationsByKey.get(key);
    if (pending) return pending;

    this.validateChallenge(challenge);
    await this.validateSignature(challenge, signature);
    // Several valid requests can finish signature recovery together; only the
    // first continuation reserves this K and queues a relay transaction.
    const racedRow = this.rowsByKey.get(key);
    if (racedRow) return racedRow;
    const racedActivation = this.activationsByKey.get(key);
    if (racedActivation) return racedActivation;
    if (this.usedNonces.has(challenge.nonce)) {
      throw new Error("ChallengeUsed");
    }
    this.usedNonces.add(challenge.nonce);

    const activation = this.queue.then(() =>
      this.prepareAndBroadcast(challenge),
    );
    this.activationsByKey.set(key, activation);
    this.queue = activation.then(
      () => undefined,
      () => undefined,
    );
    try {
      return await activation;
    } finally {
      this.activationsByKey.delete(key);
    }
  }

  private validateChallenge(challenge: Challenge): void {
    const issued = this.outstandingChallenges.get(challenge.nonce);
    if (
      !issued ||
      issued.k.toLowerCase() !== challenge.k.toLowerCase() ||
      issued.expiry !== challenge.expiry ||
      challenge.chainId !== this.chainId
    ) {
      throw new Error("InvalidChallenge");
    }
    if (challenge.expiry < BigInt(Math.floor(this.now() / 1000))) {
      throw new Error("ChallengeExpired");
    }
    if (this.usedNonces.has(challenge.nonce)) {
      throw new Error("ChallengeUsed");
    }
  }

  private async validateSignature(
    challenge: Challenge,
    signature: Hex,
  ): Promise<void> {
    let valid = false;
    try {
      valid = await verifyTypedData({
        address: challenge.k,
        domain: domainRelay(this.chainId),
        types: challengeTypes,
        primaryType: "Challenge",
        message: {
          k: challenge.k,
          nonce: challenge.nonce,
          expiry: challenge.expiry,
        },
        signature,
      });
    } catch {
      valid = false;
    }
    if (!valid) {
      throw new Error("InvalidSignature");
    }
  }

  private async prepareAndBroadcast(challenge: Challenge): Promise<LedgerRow> {
    const existing = this.rowsByKey.get(challenge.k.toLowerCase());
    if (existing) {
      return existing;
    }

    const relayBalance = await this.adapter.balance();
    if (relayBalance < this.minimumBalanceWei) {
      throw new Error("RelayBelowMinimum");
    }

    const prepared = await this.adapter.prepareOneWei(challenge.k);
    const nextDailyReservation = this.dailyReservation() + prepared.maxFeeWei;
    if (nextDailyReservation > this.dailyBudgetWei) {
      throw new Error("DailyBudgetExceeded");
    }

    const row: LedgerRow = {
      k: challenge.k,
      challenge,
      rawTx: prepared.rawTx,
      hash: prepared.hash,
      nonce: prepared.nonce.toString(),
      maxFeeWei: prepared.maxFeeWei.toString(),
      createdAt: this.now(),
      state: "prepared",
    };

    // Persist and fsync the signed transaction before contacting the RPC broadcaster.
    await this.append(row);
    this.rowsByKey.set(challenge.k.toLowerCase(), row);

    try {
      await this.adapter.broadcast(row);
      row.state = "broadcast";
      await this.append(row);
      return row;
    } catch (error) {
      row.state = "unknown";
      await this.append(row);
      throw error;
    }
  }

  private dailyReservation(): bigint {
    const cutoff = this.now() - dailyWindowMilliseconds;
    return [...this.rowsByKey.values()]
      .filter((row) => row.createdAt >= cutoff)
      .reduce((sum, row) => sum + BigInt(row.maxFeeWei), 0n);
  }

  private async readLedger(): Promise<void> {
    let contents: string;
    try {
      contents = await readFile(this.ledgerPath, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return;
      }
      throw error;
    }

    for (const line of contents.split("\n").filter(Boolean)) {
      const row = JSON.parse(line, (_key, value: unknown) =>
        _key === "expiry" ? BigInt(String(value)) : value,
      ) as LedgerRow;
      this.rowsByKey.set(row.k.toLowerCase(), row);
      this.usedNonces.add(row.challenge.nonce);
    }
  }

  private async reconcilePendingRows(): Promise<void> {
    for (const row of this.rowsByKey.values()) {
      if (row.state === "confirmed") {
        continue;
      }

      const state = await this.adapter.reconcile(row);
      row.state =
        state === "confirmed"
          ? "confirmed"
          : state === "pending"
            ? "broadcast"
            : "unknown";
      await this.append(row);
    }
  }

  private async append(row: LedgerRow): Promise<void> {
    const serialized = JSON.stringify(row, (_key, value: unknown) =>
      typeof value === "bigint" ? value.toString() : value,
    );
    await appendFile(this.ledgerPath, `${serialized}\n`);

    const handle = await open(this.ledgerPath, "a");
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  }
}
