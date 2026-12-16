// Claim, permit + book-intent signing and sending through the sponsor.
import { calldata, signatures } from "@sdk/fairslot";
import { hashOffer } from "@sdk/typed";
import { sendSponsoredTransaction } from "@sdk/sponsored-send";
import { config } from "../../../config";
import type { BookingInput, PermitBundle } from "../types";
import { readDecodedEvents } from "./events";
import { preparePreflight } from "./preflight";
import type { Reads } from "./reads";
import { splitSignature, transactionOptions, zeroBytes32 } from "./shared";

const ONE_HOUR = 3600n;

function nowPlusOneHour(): bigint {
  return BigInt(Math.floor(Date.now() / 1000)) + ONE_HOUR;
}

// The owner signs a Permit so the Book contract can pull the deposit without an approve tx.
async function signPermit(input: BookingInput, reads: Reads): Promise<PermitBundle> {
  const deadline = nowPlusOneHour();
  const typedPermit = {
    owner: input.owner.address,
    spender: config.book,
    value: input.offer.deposit,
    nonce: await reads.tokenNonce(input.owner.address),
    deadline,
  };
  const signature = await signatures.permit(input.owner, config.chainId, typedPermit);
  return {
    use: true,
    value: typedPermit.value,
    deadline,
    ...splitSignature(signature),
  };
}

const noPermit: PermitBundle = {
  use: false,
  value: 0n,
  deadline: 0n,
  v: 0,
  r: zeroBytes32,
  s: zeroBytes32,
};

export function createBookingSteps(reads: Reads) {
  return {
    // Demo tokens: the owner signs a Claim, the session key K sends it.
    async sendClaim(input: BookingInput, nonce: bigint, deadline: bigint) {
      const claim = {
        owner: input.owner.address,
        executor: input.sessionKey.address,
        nonce,
        deadline,
      };
      const signature = await signatures.claim(input.owner, config.chainId, claim);
      const sent = await sendSponsoredTransaction(
        transactionOptions,
        input.sessionKey,
        config.customerSponsor,
        "0x",
        config.token,
        calldata.claim({ ...claim, signature }),
      );
      const result = await readDecodedEvents(sent.hash);
      if (result?.status !== "success") throw new Error("ClaimFailed");
      const balance = await reads.tokenBalance(input.owner.address);
      if (balance < input.offer.deposit) throw new Error("ClaimBalanceInsufficient");
      return sent.hash;
    },

    async prepareBook(
      input: BookingInput,
      needsPermit: boolean,
      nonce: bigint,
      onSignature: (step: "permit" | "bookIntent") => void,
    ) {
      if (needsPermit) onSignature("permit");
      const permit = needsPermit ? await signPermit(input, reads) : { ...noPermit };
      const intent = {
        offerHash: hashOffer(input.offer),
        owner: input.owner.address,
        executor: input.sessionKey.address,
        nonce,
        deadline: nowPlusOneHour(),
      };
      onSignature("bookIntent");
      const ownerSignature = await signatures.bookIntent(input.owner, config.chainId, intent);
      permit.callData = calldata.book({
        offer: input.offer,
        shopSignature: input.shopSignature,
        intent,
        ownerSignature,
        permit,
      });
      return permit;
    },

    async preflight({ input, permit }: { input: BookingInput; permit: PermitBundle }) {
      if (!permit.callData) throw new Error("BookCallDataMissing");
      await preparePreflight(config.book, permit.callData, input.sessionKey);
    },

    async sendBook(input: BookingInput, permit: PermitBundle) {
      if (!permit.callData) throw new Error("BookCallDataMissing");
      const sent = await sendSponsoredTransaction(
        transactionOptions,
        input.sessionKey,
        config.customerSponsor,
        "0x",
        config.book,
        permit.callData,
      );
      return sent.hash;
    },
  };
}
