import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  encodeAbiParameters,
  keccak256,
  type Address,
  type Hex,
  type LocalAccount,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { calldata, addresses, signatures } from "../sdk/fairslot.js";
import { JsonRpcClient } from "../sdk/rpc.js";
import { quoteFees } from "../sdk/fees.js";
import { classifyTx } from "../sdk/classify.js";
import { hashOffer, type Offer } from "../sdk/typed.js";
import {
  sendSelfTransaction,
  sendSponsoredTransaction,
} from "./live-transaction.js";
import {
  formatMeasurementMarkdown,
  summarizeMeasurements,
  toJsonSafe,
  type CycleMeasurement,
  type MeasurementRun,
  type MeasurementTransaction,
  type MeasureBranch,
  type MeasureWarmth,
} from "./measure-model.js";

const deposit = 5_000_000n;
// Measured self cycle (run 1): fees ~0.000486 PROS; largest single reservation (bookSelf limit x 2 gwei) ~0.00072.
// 0.0015 PROS covers both with margin at maxFee 2 gwei. Leftover stays with the throwaway customer wallet.
const selfFundingWei = 1_500_000_000_000_000n;
// A warm self-pay wallet is funded ONCE and must cover every cycle. A transaction is only accepted when
// the balance covers gasLimit x maxFee (not the realised fee), so keep a margin of 0.0009 PROS on top of
// ~0.00045 PROS per cycle (realised self-pay cost is ~0.00036 PROS per cycle).
function warmSelfFundingWei(cycles: number): bigint {
  return BigInt(cycles) * 450_000_000_000_000n + 900_000_000_000_000n;
}
const defaultGasPriceCap = 10_000_000_000n;
const slotLengthSeconds = 1_800n;
const tokenNonceSelector = "0x7ecebe00";
const bookingIdParameters = [
  { type: "uint256" },
  { type: "address" },
  { type: "address" },
  { type: "uint256" },
] as const;

export interface MeasureCommandOptions {
  cycles: number;
  mode: "sponsored" | "self" | "both";
  warmth: MeasureWarmth;
  payer: Address;
  rpcUrl: string;
  funderPrivateKey: Hex;
  gasPriceCap?: bigint;
  outputDirectory?: string;
}

interface LiveContext {
  rpc: JsonRpcClient;
  funder: LocalAccount;
  payer: Address;
  chainId: number;
  gasPriceCap: bigint;
  warmth: MeasureWarmth;
  transactions: MeasurementTransaction[];
  signatureCounts: number;
  transactionOptions: {
    rpc: JsonRpcClient;
    chainId: number;
    gasPriceCap: bigint;
    sponsorGasLimitCap: bigint;
  };
}

interface BranchWallets {
  owner: LocalAccount;
  shop: LocalAccount;
  executor: LocalAccount;
}

function newAccount(): LocalAccount {
  return privateKeyToAccount(generatePrivateKey());
}

function randomNonce(): bigint {
  return BigInt(`0x${randomBytes(32).toString("hex")}`);
}

function gweiOrZero(value: bigint): bigint {
  return value;
}

function appendSuccessfulTransaction(
  context: LiveContext,
  values: Omit<
    MeasurementTransaction,
    | "phase"
    | "hash"
    | "status"
    | "feeWei"
    | "quotaReservedWei"
    | "evidence"
    | "error"
  >,
  result: Awaited<ReturnType<typeof sendSelfTransaction>>,
  phase: "setup" | "cycle",
): void {
  if (result.evidence.status === null || result.evidence.feeWei === null) {
    throw new Error("RequiredReceiptFeeEvidenceUnavailable");
  }
  context.transactions.push({
    ...values,
    phase,
    hash: result.hash,
    status: result.evidence.status ?? -1,
    feeWei: BigInt(result.evidence.feeWei),
    quotaReservedWei: BigInt(result.evidence.reservationUpperBoundWei ?? result.evidence.quotaReservedWei ?? "0"),
    evidence: result.evidence,
  });
}

function appendFailedTransaction(
  context: LiveContext,
  values: Omit<
    MeasurementTransaction,
    "phase" | "hash" | "status" | "feeWei" | "quotaReservedWei" | "error"
  >,
  error: unknown,
  phase: "setup" | "cycle",
): void {
  const preflight =
    typeof error === "object" && error !== null && "preflight" in error
      ? (error as { preflight: unknown }).preflight
      : undefined;
  const rpcErrorCode =
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof (error as { code?: unknown }).code === "number"
      ? (error as { code: number }).code
      : undefined;
  const timedOut =
    error instanceof Error &&
    (error.name === "AbortError" || /timeout|timed out/i.test(error.message));
  const classification = classifyTx({
    ...(rpcErrorCode === undefined ? {} : { rpcErrorCode }),
    ...(timedOut ? { timedOut: true } : {}),
  });
  context.transactions.push({
    ...values,
    phase,
    hash: null,
    status: null,
    feeWei: 0n,
    quotaReservedWei: 0n,
    evidence: {
      classifier: classification.classification,
      classifierReason: classification.reason,
      ...(classification.rpcErrorCode === undefined
        ? {}
        : { rpcErrorCode: classification.rpcErrorCode }),
      ...(preflight === undefined ? {} : { preflight }),
    },
    error: error instanceof Error ? error.message : "UnknownError",
  });
}

async function sendOperation(
  context: LiveContext,
  wallets: BranchWallets,
  branch: MeasureBranch,
  cycle: number,
  phase: "setup" | "cycle",
  operation: string,
  role: MeasurementTransaction["role"],
  sender: LocalAccount,
  to: Address,
  data: Hex,
  sponsored: boolean,
): Promise<boolean> {
  const metadata = {
    cycle,
    branch,
    warmth: phase === "setup" ? ("warm" as const) : context.warmth,
    operation,
    role,
  };
  try {
    const result = sponsored
      ? await sendSponsoredTransaction(
          context.transactionOptions,
          sender,
          context.payer,
          "0x",
          to,
          data,
        )
      : await sendSelfTransaction(context.transactionOptions, sender, to, data);
    appendSuccessfulTransaction(context, metadata, result, phase);
    return result.evidence.status === 1;
  } catch (error) {
    appendFailedTransaction(context, metadata, error, phase);
    return false;
  }
}

function customerSignatures(context: LiveContext, amount: number): void {
  context.signatureCounts += amount;
}

function appBlock(
  options: MeasureCommandOptions,
  cap: bigint,
  funder: LocalAccount,
  rpc: JsonRpcClient,
) {
  return {
    rpc,
    funder,
    payer: options.payer,
    chainId: 688689,
    gasPriceCap: cap,
    transactions: [] as MeasurementTransaction[],
    signatureCounts: 0,
    transactionOptions: {
      rpc,
      chainId: 688689,
      gasPriceCap: cap,
      sponsorGasLimitCap: 10_000_000n,
    },
    warmth: options.warmth,
  };
}

async function chainTimestamp(rpc: JsonRpcClient): Promise<bigint> {
  const block = await rpc.call<{ timestamp: Hex }>("eth_getBlockByNumber", [
    "latest",
    false,
  ]);
  return BigInt(block.timestamp);
}

async function readTokenNonce(
  rpc: JsonRpcClient,
  owner: Address,
): Promise<bigint> {
  const addressWord = owner.slice(2).toLowerCase().padStart(64, "0");
  const result = await rpc.call<Hex>("eth_call", [
    {
      to: addresses.token,
      data: `${tokenNonceSelector}${addressWord}`,
    },
    "latest",
  ]);
  return BigInt(result);
}

async function fundCustomer(
  context: LiveContext,
  wallets: BranchWallets,
  cycle: number,
  phase: "setup" | "cycle",
  amountWei: bigint = selfFundingWei,
): Promise<boolean> {
  try {
    const result = await sendSelfTransaction(
      context.transactionOptions,
      context.funder,
      wallets.owner.address,
      "0x",
      amountWei,
    );
    appendSuccessfulTransaction(
      context,
      {
        cycle,
        branch: "self",
        warmth: phase === "setup" ? "warm" : context.warmth,
        operation: "funderTopUp",
        role: "funder",
      },
      result,
      phase,
    );
    return result.evidence.status === 1;
  } catch (error) {
    appendFailedTransaction(
      context,
      {
        cycle,
        branch: "self",
        warmth: phase === "setup" ? "warm" : context.warmth,
        operation: "funderTopUp",
        role: "funder",
      },
      error,
      phase,
    );
    return false;
  }
}

async function activateExecutor(
  context: LiveContext,
  wallets: BranchWallets,
  cycle: number,
  phase: "setup" | "cycle",
): Promise<boolean> {
  try {
    const result = await sendSelfTransaction(
      context.transactionOptions,
      context.funder,
      wallets.executor.address,
      "0x",
      1n,
    );
    appendSuccessfulTransaction(
      context,
      {
        cycle,
        branch: "sponsored",
        warmth: phase === "setup" ? "warm" : context.warmth,
        operation: "activateExecutor",
        role: "relay",
      },
      result,
      phase,
    );
    return result.evidence.status === 1;
  } catch (error) {
    appendFailedTransaction(
      context,
      {
        cycle,
        branch: "sponsored",
        warmth: phase === "setup" ? "warm" : context.warmth,
        operation: "activateExecutor",
        role: "relay",
      },
      error,
      phase,
    );
    return false;
  }
}

async function claimTokens(
  context: LiveContext,
  wallets: BranchWallets,
  branch: MeasureBranch,
  cycle: number,
  phase: "setup" | "cycle",
): Promise<boolean> {
  const now = await chainTimestamp(context.rpc);
  const deadline = now + 3_600n;
  const claim = {
    owner: wallets.owner.address,
    executor:
      branch === "sponsored" ? wallets.executor.address : wallets.owner.address,
    nonce: randomNonce(),
    deadline,
  };
  const signature = await signatures.claim(
    wallets.owner,
    context.chainId,
    claim,
  );
  customerSignatures(context, 1);
  const data = calldata.claim({
    owner: claim.owner,
    deadline: claim.deadline,
    nonce: claim.nonce,
    signature,
  });
  return sendOperation(
    context,
    wallets,
    branch,
    cycle,
    phase,
    "claim",
    branch === "sponsored" ? "customer" : "customer",
    branch === "sponsored" ? wallets.executor : wallets.owner,
    addresses.token,
    data,
    branch === "sponsored",
  );
}

function buildOffer(now: bigint, cycle: number, shop: Address): Offer {
  const earliest = now + 3_600n;
  const firstSlot =
    ((earliest + slotLengthSeconds - 1n) / slotLengthSeconds) *
    slotLengthSeconds;
  const start = firstSlot + BigInt(cycle - 1) * slotLengthSeconds;
  return {
    shop,
    resourceId: keccak256(`0x${randomBytes(32).toString("hex")}`),
    start,
    end: start + slotLengthSeconds,
    deposit,
    cancelBy: start - 300n,
    feeBps: 100,
    offerId: randomNonce(),
    expiry: start - 1n,
  };
}

function computeBookingId(owner: Address, nonce: bigint, chainId: number): Hex {
  const encoded = encodeAbiParameters(bookingIdParameters, [
    BigInt(chainId),
    addresses.book,
    owner,
    nonce,
  ]);
  return keccak256(encoded);
}

async function bookAndCancel(
  context: LiveContext,
  wallets: BranchWallets,
  branch: MeasureBranch,
  cycle: number,
  phase: "setup" | "cycle",
): Promise<void> {
  const now = await chainTimestamp(context.rpc);
  const offer = buildOffer(now, cycle, wallets.shop.address);
  const shopSignature = await signatures.offer(
    wallets.shop,
    context.chainId,
    offer,
  );
  const offerHash = hashOffer(offer);
  const bookingNonce = randomNonce();
  let bookingId: Hex;
  let bookData: Hex;

  if (branch === "sponsored") {
    const deadline = now + 3_600n;
    const intent = {
      offerHash,
      owner: wallets.owner.address,
      executor: wallets.executor.address,
      nonce: randomNonce(),
      deadline,
    };
    const ownerSignature = await signatures.bookIntent(
      wallets.owner,
      context.chainId,
      intent,
    );
    const permitNonce = await readTokenNonce(
      context.rpc,
      wallets.owner.address,
    );
    const permit = {
      owner: wallets.owner.address,
      spender: addresses.book,
      value: deposit,
      nonce: permitNonce,
      deadline: now + 3_600n,
    };
    const permitSignature = await signatures.permit(
      wallets.owner,
      context.chainId,
      permit,
    );
    customerSignatures(context, 2);
    const signatureBytes = permitSignature.slice(2);
    const r = `0x${signatureBytes.slice(0, 64)}` as Hex;
    const s = `0x${signatureBytes.slice(64, 128)}` as Hex;
    let v = Number.parseInt(signatureBytes.slice(128, 130), 16);
    if (v < 27) v += 27;
    bookData = calldata.book({
      offer,
      shopSignature,
      intent,
      ownerSignature,
      permit: {
        use: true,
        value: deposit,
        deadline: permit.deadline,
        v,
        r,
        s,
      },
    });
    bookingId = computeBookingId(
      wallets.owner.address,
      intent.nonce,
      context.chainId,
    );
    const success = await sendOperation(
      context,
      wallets,
      branch,
      cycle,
      phase,
      "book",
      "customer",
      wallets.executor,
      addresses.book,
      bookData,
      true,
    );
    if (!success) return;
    const cancelDeadline = now + 3_600n;
    const action = {
      bookingId,
      action: 1,
      stars: 0,
      commentHash: `0x${"00".repeat(32)}` as Hex,
      executor: wallets.executor.address,
      nonce: randomNonce(),
      deadline: cancelDeadline,
    };
    const cancelSignature = await signatures.customerAction(
      wallets.owner,
      context.chainId,
      action,
    );
    customerSignatures(context, 1);
    await sendOperation(
      context,
      wallets,
      branch,
      cycle,
      phase,
      "cancel",
      "customer",
      wallets.executor,
      addresses.book,
      calldata.cancel(action, cancelSignature),
      true,
    );
    return;
  }

  const allowance = calldata.approve(addresses.book, deposit);
  if (
    !(await sendOperation(
      context,
      wallets,
      branch,
      cycle,
      phase,
      "approve",
      "customer",
      wallets.owner,
      addresses.token,
      allowance,
      false,
    ))
  )
    return;

  bookData = calldata.bookSelf(offer, shopSignature, bookingNonce);
  bookingId = computeBookingId(
    wallets.owner.address,
    bookingNonce,
    context.chainId,
  );
  if (
    !(await sendOperation(
      context,
      wallets,
      branch,
      cycle,
      phase,
      "bookSelf",
      "customer",
      wallets.owner,
      addresses.book,
      bookData,
      false,
    ))
  )
    return;
  await sendOperation(
    context,
    wallets,
    branch,
    cycle,
    phase,
    "cancelSelf",
    "customer",
    wallets.owner,
    addresses.book,
    calldata.cancelSelf(bookingId),
    false,
  );
}

async function prepareWarmWallets(
  context: LiveContext,
  branch: MeasureBranch,
  cycles: number,
): Promise<BranchWallets> {
  const wallets = {
    owner: newAccount(),
    shop: newAccount(),
    executor: newAccount(),
  };
  if (branch === "sponsored") {
    if (!(await activateExecutor(context, wallets, 0, "setup"))) {
      throw new Error("WarmExecutorActivationFailed");
    }
  } else if (!(await fundCustomer(context, wallets, 0, "setup", warmSelfFundingWei(cycles)))) {
    throw new Error("WarmCustomerFundingFailed");
  }
  if (!(await claimTokens(context, wallets, branch, 0, "setup"))) {
    throw new Error("WarmTokenClaimFailed");
  }
  return wallets;
}

function branchChoices(mode: MeasureCommandOptions["mode"]): MeasureBranch[] {
  return mode === "both" ? ["sponsored", "self"] : [mode];
}

function cycleMetrics(
  transactions: readonly MeasurementTransaction[],
  cycle: number,
  branch: MeasureBranch,
  warmth: MeasureWarmth,
): CycleMeasurement {
  const current = transactions.filter(
    (item) =>
      item.cycle === cycle && item.branch === branch && item.phase === "cycle",
  );
  const customerTransactions = current.filter(
    (item) => item.role === "customer",
  );
  return {
    branch,
    warmth,
    cycle,
    systemFeeWei:
      current.reduce((sum, item) => sum + item.feeWei, 0n) +
      BigInt(
        current.filter(
          (item) =>
            item.operation === "activateExecutor" && item.status === 1,
        ).length,
      ),
    quotaReservedWei: current.reduce(
      (sum, item) => sum + item.quotaReservedWei,
      0n,
    ),
    customerProsWei:
      branch === "self"
        ? customerTransactions.reduce((sum, item) => sum + item.feeWei, 0n)
        : 0n,
    customerTxCount: customerTransactions.length,
    customerSignatureCount: 0,
    failedTxCount: current.filter((item) => item.status !== 1).length,
  };
}

function applySignatureCounts(
  cycles: CycleMeasurement[],
  signaturesByCycle: ReadonlyMap<string, number>,
): void {
  for (const cycle of cycles) {
    cycle.customerSignatureCount =
      signaturesByCycle.get(`${cycle.branch}:${cycle.cycle}`) ?? 0;
  }
}

async function estimateFunderRequirement(
  options: MeasureCommandOptions,
  context: LiveContext,
): Promise<{ requiredWei: bigint; balanceWei: bigint }> {
  const numberOfO =
    options.warmth === "warm"
      ? options.mode === "self" || options.mode === "both"
        ? 1
        : 0
      : options.mode === "both" || options.mode === "self"
        ? options.cycles
        : 0;
  const sponsoredActivations =
    options.mode === "self"
      ? 0
      : options.warmth === "warm"
        ? 1
        : options.cycles;
  const gasReserve =
    BigInt(sponsoredActivations + numberOfO) * 21_000n * context.gasPriceCap;
  const fundingReserve = options.warmth === "warm"
    ? BigInt(numberOfO) * warmSelfFundingWei(options.cycles)
    : BigInt(numberOfO) * selfFundingWei;
  const requiredWei =
    gasReserve + fundingReserve + BigInt(sponsoredActivations);
  const balanceWei = BigInt(
    await context.rpc.call<Hex>("eth_getBalance", [
      context.funder.address,
      "latest",
    ]),
  );
  return { requiredWei, balanceWei };
}

export async function runLiveMeasurement(
  options: MeasureCommandOptions,
): Promise<MeasurementRun> {
  if (!Number.isInteger(options.cycles) || options.cycles < 1) {
    throw new Error("cycles must be a positive integer");
  }

  const rpc = new JsonRpcClient(options.rpcUrl);
  const funder = privateKeyToAccount(options.funderPrivateKey);
  const networkChainId = Number(BigInt(await rpc.call<Hex>("eth_chainId")));
  if (networkChainId !== 688689) {
    throw new Error(`WrongChain:${networkChainId}`);
  }
  const gasPriceCap = options.gasPriceCap ?? defaultGasPriceCap;
  const fees = await quoteFees(rpc, gasPriceCap);
  console.log(
    `Fee policy: baseFee ${fees.baseFeePerGas} wei, maxFee ${fees.maxFeePerGas} wei (eth_gasPrice suggests ${fees.rpcSuggestedGasPrice} wei)`,
  );

  const context = appBlock(
    { ...options, gasPriceCap },
    gasPriceCap,
    funder,
    rpc,
  );
  const budget = await estimateFunderRequirement(options, context);
  console.log(`Estimated minimum funder balance: ${budget.requiredWei} wei`);
  if (budget.balanceWei < budget.requiredWei) {
    throw new Error(
      `FunderBalanceInsufficient: need ${budget.requiredWei} wei`,
    );
  }

  const cycles: CycleMeasurement[] = [];
  const signaturesByCycle = new Map<string, number>();
  for (const branch of branchChoices(options.mode)) {
    const warmWallets =
      options.warmth === "warm"
        ? await prepareWarmWallets(context, branch, options.cycles)
        : null;

    for (let index = 1; index <= options.cycles; index += 1) {
      const wallets = warmWallets ?? {
        owner: newAccount(),
        shop: newAccount(),
        executor: newAccount(),
      };
      const phase = options.warmth === "warm" ? "cycle" : "cycle";
      const priorSignatures = context.signatureCounts;

      if (options.warmth === "cold") {
        const funded =
          branch === "self"
            ? await fundCustomer(context, wallets, index, phase)
            : await activateExecutor(context, wallets, index, phase);
        if (
          !funded ||
          !(await claimTokens(context, wallets, branch, index, phase))
        ) {
          const metric = cycleMetrics(
            context.transactions,
            index,
            branch,
            options.warmth,
          );
          cycles.push(metric);
          signaturesByCycle.set(
            `${branch}:${index}`,
            context.signatureCounts - priorSignatures,
          );
          continue;
        }
      }

      if (
        !context.transactions.some(
          (item) =>
            item.cycle === index && item.branch === branch && item.error,
        )
      ) {
        await bookAndCancel(context, wallets, branch, index, phase);
      }

      const metric = cycleMetrics(
        context.transactions,
        index,
        branch,
        options.warmth,
      );
      cycles.push(metric);
      signaturesByCycle.set(
        `${branch}:${index}`,
        context.signatureCounts - priorSignatures,
      );
    }
  }
  applySignatureCounts(cycles, signaturesByCycle);

  const run: MeasurementRun = {
    dryRun: false,
    cycles,
    transactions: context.transactions,
    summaries: summarizeMeasurements(cycles),
    conditionNotes: [
      `Comparison uses the same FairSlot contracts and ${deposit} token-unit deposit.`,
      "Sponsored mode uses owner permit on each booking; self mode sends approve before each bookSelf.",
      "Cold setup is included in cycle totals. Warm activation and token claim are stored as setup evidence outside cycle totals.",
      "Funder top-ups and relay activation fees are included in system fees; one wei activation value is included in sponsored cycle totals.",
    ],
  };

  const directory = options.outputDirectory ?? "evidence";
  await mkdir(directory, { recursive: true });
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const jsonPath = join(directory, `measure-${timestamp}.json`);
  const markdownPath = join(directory, `measure-${timestamp}.md`);
  await writeFile(jsonPath, `${JSON.stringify(toJsonSafe(run), null, 2)}\n`);
  await writeFile(markdownPath, formatMeasurementMarkdown(run));
  console.log(`Measurement evidence: ${jsonPath}`);
  console.log(`Measurement summary: ${markdownPath}`);
  return run;
}
