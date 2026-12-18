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
export type ActivationStatus = "pending" | "confirmed" | "unknown" | "none";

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
  relayNonces?(): Promise<{ latest: bigint; pending: bigint }>;
  accountState?(k: Address): Promise<{ balance: bigint; nonce: bigint }>;
  latestBlockNumber?(): Promise<bigint>;
  blockTimestamp?(number: bigint): Promise<bigint>;
  relayNonceAt?(number: bigint): Promise<bigint>;
}

export class RelayPaused extends Error {
  constructor(readonly reason: string) { super(`RelayPaused:${reason}`); }
}
export interface AlreadyActive { status: "already_active"; balanceWei: string; nonce: string }
export type ActivationResult = LedgerRow | AlreadyActive;
export interface RelayCapacities { challenges: number; ledgerRows: number; queueDepth: number }

const challengeTypes = {
  Challenge: [
    { name: "k", type: "address" },
    { name: "nonce", type: "bytes32" },
    { name: "expiry", type: "uint64" },
  ],
} as const;

const challengeLifetimeSeconds = 5n * 60n;
const dailyWindowMilliseconds = 24 * 60 * 60 * 1000;
const maximumChallenges = 10_000;
const maximumRows = 100_000;
const maximumQueueDepth = 1_000;

export class RelayEngine {
  private readonly usedNonces = new Set<string>();
  private readonly rowsByKey = new Map<string, LedgerRow>();
  // K that proved key possession (signed challenge) and was already active on chain (e.g. activated before a relay restart).
  private readonly chainActiveKeys = new Set<string>();
  private readonly activationsByKey = new Map<string, Promise<ActivationResult>>();
  private readonly outstandingChallenges = new Map<string, Challenge>();
  private queue: Promise<void> = Promise.resolve();
  private queueDepth = 0;
  private pausedReason: string | null = null;
  private reconcileTimer: NodeJS.Timeout | undefined;
  // The relay nonce just before the first block of a UTC day never changes during that day,
  // so the binary search over block timestamps runs once per day, not once per activation.
  private dayMarker: { midnight: number; nonce: bigint } | null = null;

  constructor(
    private readonly ledgerPath: string,
    private readonly chainId: number,
    private readonly adapter: RelayAdapter,
    private readonly minimumBalanceWei: bigint,
    private readonly dailyBudgetWei: bigint,
    private readonly now: () => number = Date.now,
    private readonly dailyTxReservationWei = 21_000n * 10_000_000_000n + 1n,
    private readonly capacities: Partial<RelayCapacities> = {},
  ) {}

  async load(): Promise<void> {
    await mkdir(dirname(resolve(this.ledgerPath)), { recursive: true });
    await this.readLedger();
    await this.reconcilePendingRows();
    await this.refreshChainPause();
  }

  challenge(k: Address): Challenge {
    this.pruneChallenges();
    if (this.outstandingChallenges.size >= (this.capacities.challenges ?? maximumChallenges)) throw new Error("ChallengeCapacityExceeded");
    const challenge: Challenge = {
      k,
      nonce: `0x${randomBytes(32).toString("hex")}` as Hex,
      expiry: BigInt(Math.floor(this.now() / 1000)) + challengeLifetimeSeconds,
      chainId: this.chainId,
    };
    this.outstandingChallenges.set(challenge.nonce, challenge);
    return challenge;
  }

  get pauseReason(): string | null { return this.pausedReason; }

  hasActivationRecord(k: Address): boolean {
    return this.rowsByKey.get(k.toLowerCase())?.state === "confirmed" || this.chainActiveKeys.has(k.toLowerCase());
  }

  startReconciliation(intervalMs = 30_000): void {
    if (this.reconcileTimer) return;
    this.reconcileTimer = setInterval(() => {
      this.pruneChallenges();
      void this.reconcilePendingRows().then(() => this.refreshChainPause()).catch(() => {
        this.pausedReason = "reconcile_unavailable";
      });
    }, intervalMs);
    this.reconcileTimer.unref();
  }

  stopReconciliation(): void { if (this.reconcileTimer) clearInterval(this.reconcileTimer); this.reconcileTimer = undefined; }

  async activationStatus(k: string): Promise<ActivationStatus> {
    const row = this.rowsByKey.get(k.toLowerCase());
    if (!row) {
      if (!this.adapter.accountState) return "none";
      try {
        const state = await this.adapter.accountState(k as Address);
        return state.balance > 0n || state.nonce > 0n ? "confirmed" : "none";
      } catch { return "unknown"; }
    }
    if (row.state === "confirmed") return "confirmed";
    if (row.state === "prepared" || row.state === "broadcast") return "pending";
    return "unknown";
  }

  private pruneChallenges(): void {
    const now = BigInt(Math.floor(this.now() / 1000));
    for (const [nonce, challenge] of this.outstandingChallenges) {
      if (challenge.expiry < now) {
        this.outstandingChallenges.delete(nonce);
        this.usedNonces.delete(nonce);
      }
    }
  }

  async activate(challenge: Challenge, signature: Hex): Promise<ActivationResult> {
    await this.refreshChainPause();
    if (this.pausedReason) throw new RelayPaused(this.pausedReason);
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
    if (this.queueDepth >= (this.capacities.queueDepth ?? maximumQueueDepth)) throw new Error("RelayQueueFull");
    this.usedNonces.add(challenge.nonce);
    this.queueDepth += 1;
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
      this.queueDepth -= 1;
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

  private async prepareAndBroadcast(challenge: Challenge): Promise<ActivationResult> {
    const existing = this.rowsByKey.get(challenge.k.toLowerCase());
    if (existing) {
      return existing;
    }

    if (this.adapter.accountState) {
      const state = await this.adapter.accountState(challenge.k);
      if (state.balance > 0n || state.nonce > 0n) {
        // The challenge signature was already verified by activate(): remember K so /voucher works after a relay restart.
        if (this.chainActiveKeys.size < (this.capacities.ledgerRows ?? maximumRows)) {
          this.chainActiveKeys.add(challenge.k.toLowerCase());
        }
        return { status: "already_active", balanceWei: state.balance.toString(), nonce: state.nonce.toString() };
      }
    }

    const relayBalance = await this.adapter.balance();
    if (relayBalance < this.minimumBalanceWei) {
      throw new Error("RelayBelowMinimum");
    }

    const prepared = await this.adapter.prepareOneWei(challenge.k);
    if (this.rowsByKey.size >= (this.capacities.ledgerRows ?? maximumRows)) throw new Error("RelayLedgerCapacityExceeded");
    let reservedToday: bigint;
    try { reservedToday = await this.dailyReservation(); }
    catch {
      this.pausedReason = "daily_budget_marker_unavailable";
      throw new RelayPaused(this.pausedReason);
    }
    const nextDailyReservation = reservedToday + prepared.maxFeeWei + 1n;
    if (nextDailyReservation > this.dailyBudgetWei) {
      this.pausedReason = "daily_budget_exceeded";
      throw new RelayPaused(this.pausedReason);
    }

    const row: LedgerRow = {
      k: challenge.k,
      challenge,
      rawTx: prepared.rawTx,
      hash: prepared.hash,
      nonce: prepared.nonce.toString(),
      maxFeeWei: (prepared.maxFeeWei + 1n).toString(),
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

  private async dailyReservation(): Promise<bigint> {
    if (this.adapter.latestBlockNumber && this.adapter.blockTimestamp && this.adapter.relayNonceAt) {
      const latestBlock = await this.adapter.latestBlockNumber();
      const latestNonce = await this.adapter.relayNonceAt(latestBlock);
      const now = new Date(this.now());
      const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) / 1000;
      const marker = this.dayMarker?.midnight === midnight
        ? this.dayMarker.nonce
        : await this.findDayMarkerNonce(latestBlock, midnight);
      this.dayMarker = { midnight, nonce: marker };
      const onchainUpperBoundCount = latestNonce > marker ? latestNonce - marker : 0n;
      const pending = [...this.rowsByKey.values()].filter((row) => row.state !== "confirmed")
        .reduce((sum, row) => sum + BigInt(row.maxFeeWei), 0n);
      // Nonce usage is a conservative count: each R transaction could consume the configured cap.
      return onchainUpperBoundCount * this.dailyTxReservationWei + pending;
    }
    const cutoff = this.now() - dailyWindowMilliseconds;
    return [...this.rowsByKey.values()]
      .filter((row) => row.state !== "confirmed" || row.createdAt >= cutoff)
      .reduce((sum, row) => sum + BigInt(row.maxFeeWei), 0n);
  }

  // Relay nonce at the last block before the UTC day started (binary search on block timestamps).
  private async findDayMarkerNonce(latestBlock: bigint, midnight: number): Promise<bigint> {
    const adapter = this.adapter as Required<Pick<typeof this.adapter, "blockTimestamp" | "relayNonceAt">>;
    let low = 0n, high = latestBlock + 1n;
    while (low < high) {
      const mid = (low + high) / 2n;
      if (mid > latestBlock) { high = mid; continue; }
      const timestamp = await adapter.blockTimestamp(mid);
      if (timestamp < BigInt(midnight)) low = mid + 1n;
      else high = mid;
    }
    if (low === 0n) throw new Error("DailyBudgetMarkerUnavailable");
    return adapter.relayNonceAt(low - 1n);
  }

  private async refreshChainPause(): Promise<void> {
    if (this.adapter.relayNonces) {
      try {
        const nonces = await this.adapter.relayNonces();
        // Pause only for R transactions in flight that this ledger does not know about (lost mapping,
        // e.g. after a redeploy wiped the file). The relay's own known in-flight txs are normal.
        const knownInFlight = BigInt([...this.rowsByKey.values()].filter((row) => row.state !== "confirmed").length);
        if (nonces.pending - nonces.latest > knownInFlight) {
          this.pausedReason = "inflight_unreconciled";
          return;
        }
        if (this.pausedReason === "inflight_unreconciled" || this.pausedReason === "relay_nonce_unavailable" || this.pausedReason === "reconcile_unavailable") {
          this.pausedReason = null;
        }
      } catch {
        this.pausedReason = "relay_nonce_unavailable";
        return;
      }
    }
    if (this.adapter.latestBlockNumber && this.adapter.blockTimestamp && this.adapter.relayNonceAt) {
      try {
        const used = await this.dailyReservation();
        this.pausedReason = used > this.dailyBudgetWei ? "daily_budget_exceeded" : null;
      } catch {
        this.pausedReason = "daily_budget_marker_unavailable";
      }
    }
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
      if (this.rowsByKey.size >= (this.capacities.ledgerRows ?? maximumRows)) throw new Error("RelayLedgerCapacityExceeded");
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
