import { randomBytes } from "node:crypto";
import { encodeAbiParameters, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { calldata, addresses, signatures } from "../sdk/fairslot.js";
import { JsonRpcClient } from "../sdk/rpc.js";
import { quoteFees } from "../sdk/fees.js";
import { preflight } from "../sdk/preflight.js";
import { hashOffer, type Offer } from "../sdk/typed.js";
import {
  sendSelfTransaction,
  sendSponsoredTransaction,
  sendSponsoredUnchecked,
} from "./live-transaction.js";

const tokenNonceSelector = "0x7ecebe00";
const balanceOfSelector = "0x70a08231";
const bookingIdParameters = [
  { type: "uint256" },
  { type: "address" },
  { type: "address" },
  { type: "uint256" },
] as const;
const paymentContextSelector = "0x1e0cf379";
const paymentContextAbi = [
  {
    type: "tuple",
    components: [
      { name: "chainId", type: "uint256" },
      { name: "sender", type: "address" },
      { name: "nonce", type: "uint64" },
      { name: "gasLimit", type: "uint64" },
      { name: "maxFeePerGas", type: "uint256" },
      { name: "effectivePriorityFeePerGas", type: "uint256" },
      {
        name: "calls",
        type: "tuple[]",
        components: [
          { name: "to", type: "address" },
          { name: "value", type: "uint256" },
          { name: "data", type: "bytes" },
        ],
      },
      { name: "payerData", type: "bytes" },
    ],
  },
] as const;

export interface LiveBoundaryOptions {
  rpcUrl: string;
  funderPrivateKey: Hex;
  payer: Address;
  gasPriceCap?: bigint;
  sponsorGasLimitCap?: bigint;
  onEvidence?: (label: string, evidence: unknown) => Promise<void>;
}

function randomNonce(): bigint {
  return BigInt(`0x${randomBytes(32).toString("hex")}`);
}

function wordAddress(address: Address): string {
  return address.slice(2).toLowerCase().padStart(64, "0");
}

async function readTokenValue(
  rpc: JsonRpcClient,
  selector: string,
  address: Address,
): Promise<bigint> {
  const data = `${selector}${wordAddress(address)}` as Hex;
  return BigInt(
    await rpc.call<Hex>("eth_call", [{ to: addresses.token, data }, "latest"]),
  );
}

async function latestTimestamp(rpc: JsonRpcClient): Promise<bigint> {
  const block = await rpc.call<{ timestamp: Hex }>("eth_getBlockByNumber", [
    "latest",
    false,
  ]);
  return BigInt(block.timestamp);
}

function bookingId(owner: Address, nonce: bigint): Hex {
  return encodeAbiParameters(bookingIdParameters, [
    688689n,
    addresses.book,
    owner,
    nonce,
  ]);
}

function offerFor(shop: Address, timestamp: bigint): Offer {
  const slotLength = 1_800n;
  const earliest = timestamp + 3_600n;
  const start = ((earliest + slotLength - 1n) / slotLength) * slotLength;
  return {
    shop,
    resourceId: `0x${randomBytes(32).toString("hex")}` as Hex,
    start,
    end: start + slotLength,
    deposit: 5_000_000n,
    cancelBy: start - 300n,
    feeBps: 100,
    offerId: randomNonce(),
    expiry: start - 1n,
  };
}

function splitSignature(signature: Hex): {
  v: number;
  r: Hex;
  s: Hex;
} {
  const compact = signature.slice(2);
  let v = Number.parseInt(compact.slice(128, 130), 16);
  if (v < 27) v += 27;
  return {
    r: `0x${compact.slice(0, 64)}` as Hex,
    s: `0x${compact.slice(64, 128)}` as Hex,
    v,
  };
}

export async function runLiveBoundary(options: LiveBoundaryOptions) {
  const rpc = new JsonRpcClient(options.rpcUrl);
  const chainId = Number(BigInt(await rpc.call<Hex>("eth_chainId")));
  if (chainId !== 688689) throw new Error(`WrongChain:${chainId}`);
  const gasPriceCap = options.gasPriceCap ?? 10_000_000_000n;
  await quoteFees(rpc, gasPriceCap);
  const funder = privateKeyToAccount(options.funderPrivateKey);
  const customer = privateKeyToAccount(generatePrivateKey());
  const shop = privateKeyToAccount(generatePrivateKey());
  const executorK1 = privateKeyToAccount(generatePrivateKey()).address;
  const executorK2 = privateKeyToAccount(generatePrivateKey());
  const txOptions = {
    rpc,
    chainId,
    gasPriceCap,
    sponsorGasLimitCap: options.sponsorGasLimitCap ?? 10_000_000n,
  };

  const activation = await sendSelfTransaction(
    txOptions,
    funder,
    executorK2.address,
    "0x",
    1n,
  );
  await options.onEvidence?.("activation", activation.evidence);
  const timestamp = await latestTimestamp(rpc);
  const claim = {
    owner: customer.address,
    executor: executorK2.address,
    nonce: randomNonce(),
    deadline: timestamp + 3_600n,
  };
  const claimSignature = await signatures.claim(customer, chainId, claim);
  const claimTransaction = await sendSponsoredTransaction(
    txOptions,
    executorK2,
    options.payer,
    "0x",
    addresses.token,
    calldata.claim({ ...claim, signature: claimSignature }),
  );
  if (claimTransaction.evidence.status !== 1) {
    throw new Error("BoundaryCustomerClaimFailed");
  }
  await options.onEvidence?.("claim", claimTransaction.evidence);

  const offer = offerFor(shop.address, timestamp);
  const offerSignature = await signatures.offer(shop, chainId, offer);
  const offerHash = hashOffer(offer);
  const intentNonce = randomNonce();
  const goodIntent = {
    offerHash,
    owner: customer.address,
    executor: executorK2.address,
    nonce: intentNonce,
    deadline: timestamp + 3_600n,
  };
  const goodIntentSignature = await signatures.bookIntent(
    customer,
    chainId,
    goodIntent,
  );
  const permitNonce = await readTokenValue(
    rpc,
    tokenNonceSelector,
    customer.address,
  );
  const permit = {
    owner: customer.address,
    spender: addresses.book,
    value: offer.deposit,
    nonce: permitNonce,
    deadline: timestamp + 3_600n,
  };
  const permitSignature = await signatures.permit(customer, chainId, permit);
  const permitParts = splitSignature(permitSignature);
  const permitCall = {
    use: true,
    value: permit.value,
    deadline: permit.deadline,
    ...permitParts,
  };
  const goodBookData = calldata.book({
    offer,
    shopSignature: offerSignature,
    intent: goodIntent,
    ownerSignature: goodIntentSignature,
    permit: permitCall,
  });

  const nonce = BigInt(
    await rpc.call<Hex>("eth_getTransactionCount", [
      executorK2.address,
      "pending",
    ]),
  );
  const estimate = BigInt(
    await rpc.call<Hex>("eth_estimateGas", [
      {
        from: executorK2.address,
        to: addresses.book,
        data: goodBookData,
        payer: options.payer,
        payerData: "0x",
      },
    ]),
  );
  const gasLimit = (estimate * 6n + 4n) / 5n;
  if (gasLimit > txOptions.sponsorGasLimitCap) {
    throw new Error(`BoundaryGasLimitAboveSponsorCap:${gasLimit}`);
  }

  const badIntent = { ...goodIntent, executor: executorK1 };
  const badIntentSignature = await signatures.bookIntent(
    customer,
    chainId,
    badIntent,
  );
  const badBookData = calldata.book({
    offer,
    shopSignature: offerSignature,
    intent: badIntent,
    ownerSignature: badIntentSignature,
    permit: permitCall,
  });
  const paymentContext = encodeAbiParameters(paymentContextAbi, [
    {
      chainId: BigInt(chainId),
      sender: executorK2.address,
      nonce,
      gasLimit,
      maxFeePerGas: gasPriceCap,
      effectivePriorityFeePerGas: 0n,
      calls: [{ to: addresses.book, value: 0n, data: badBookData }],
      payerData: "0x",
    },
  ]);
  const willPayData =
    `${paymentContextSelector}${paymentContext.slice(2)}` as Hex;
  const willPay = await rpc.call<Hex>("eth_call", [
    { from: executorK2.address, to: options.payer, data: willPayData },
    "latest",
  ]);
  if (BigInt(willPay) !== 1n) {
    throw new Error("SponsorDeclinedBoundaryPaymentContext");
  }

  const customerBalanceBefore = await readTokenValue(
    rpc,
    balanceOfSelector,
    customer.address,
  );
  const customerNativeBefore = BigInt(
    await rpc.call<Hex>("eth_getBalance", [customer.address, "latest"]),
  );
  const revertedTransaction = await sendSponsoredUnchecked(
    txOptions,
    executorK2,
    options.payer,
    "0x",
    addresses.book,
    badBookData,
    gasLimit,
  );
  const customerBalanceAfter = await readTokenValue(
    rpc,
    balanceOfSelector,
    customer.address,
  );
  const customerNativeAfter = BigInt(
    await rpc.call<Hex>("eth_getBalance", [customer.address, "latest"]),
  );
  await options.onEvidence?.("approvedAppRevert", revertedTransaction.evidence);
  if (
    revertedTransaction.evidence.status !== 0 ||
    revertedTransaction.evidence.classifier !== "APPROVED_APP_REVERT" ||
    customerBalanceAfter !== customerBalanceBefore ||
    customerNativeAfter !== customerNativeBefore
  ) {
    throw new Error(
      `BoundaryDidNotMatchExpectedOutcome:${revertedTransaction.evidence.classifier}`,
    );
  }
  const unactivated = privateKeyToAccount(generatePrivateKey());
  const preflightResult = await preflight(rpc, {
    from: unactivated.address,
    to: privateKeyToAccount(generatePrivateKey()).address,
    data: "0x",
    value: 0n,
    chainId: BigInt(chainId),
    nonce: 0n,
    gasCeiling: 1_000_000n,
    sponsorGasLimitCap: 1n,
    maxFeePerGas: gasPriceCap,
    maxFeeCap: gasPriceCap,
    priorityFeePerGas: 0n,
    payer: options.payer,
    payerData: "0x",
  });
  // The decisive, verifiable reason is that the sender was never activated (Atlantic: such an
  // account cannot be sponsored). Other reasons depend on the payer and are recorded as returned.
  if (
    preflightResult.decision !== "BLOCK" ||
    !preflightResult.reasons.includes("SenderAccountNotActivated")
  ) {
    throw new Error(
      `BoundaryPreflightDidNotBlock:${preflightResult.reasons.join(",")}`,
    );
  }

  return {
    chainId,
    sponsor: options.payer,
    activation: activation.evidence,
    claim: claimTransaction.evidence,
    approvedAppRevert: revertedTransaction.evidence,
    customerTokenBalanceBefore: customerBalanceBefore.toString(),
    customerTokenBalanceAfter: customerBalanceAfter.toString(),
    customerNativeBalanceBefore: customerNativeBefore.toString(),
    customerNativeBalanceAfter: customerNativeAfter.toString(),
    preflight: preflightResult,
  };
}
