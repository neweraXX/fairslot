import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { privateKeyToAccount } from "viem/accounts";
import { calldata } from "@sdk/fairslot";
import { parse53 } from "@sdk/tx53";
import { config } from "../../../config";
import { fakeChain } from "../../../mock/fakeChain";
import { sendBookAction } from "./shared";

const voucher = "0x8971c1e3fe62b68c54928eff8f89d81b37f462e3" as const;
const key = privateKeyToAccount(`0x${"01".repeat(32)}`);
const word = `0x${"00".repeat(32)}` as const;
const sig = `0x${"11".repeat(65)}` as const;
const action = { bookingId: word, action: 1, stars: 0, commentHash: word,
  executor: key.address, nonce: 1n, deadline: 9999999999n };
const calls = {
  book: calldata.book({
    offer: { shop: config.shopAddress, resourceId: word, start: 1n, end: 2n,
      deposit: 5_000_000n, cancelBy: 1n, feeBps: 100, offerId: 1n, expiry: 9999999999n },
    shopSignature: sig, intent: { offerHash: word, owner: key.address,
      executor: key.address, nonce: 1n, deadline: 9999999999n },
    ownerSignature: sig, permit: { use: false, value: 0n, deadline: 0n,
      v: 0, r: word, s: word },
  }),
  cancel: calldata.cancel(action, sig),
  rate: calldata.rate({ ...action, action: 2, stars: 5 }, sig),
};

beforeEach(() => {
  fakeChain.reset();
  fakeChain.fundSession(key.address);
  fakeChain.faults.applicationRevert = true;
  Object.assign(config, { voucherSponsor: voucher });
});
afterEach(() => { Object.assign(config, { voucherSponsor: undefined }); });

describe("voucher send path", () => {
  for (const [name, data] of Object.entries(calls)) {
    it(`${name} signs and sends with voucher payer data`, async () => {
      const hash = await sendBookAction(key, data);
      const raw = fakeChain.transactions.get(hash.toLowerCase())?.raw;
      expect(raw).toBeDefined();
      const tx = parse53(raw!);
      expect(tx.payer.toLowerCase()).toBe(voucher);
      expect(tx.payerData).toHaveLength(132);
      expect(tx.data).toBe(data);
    });
  }
  for (const denial of [
    "ZeroAddress", "BadOffer", "OfferExpired", "OfferIsRevoked", "SlotTaken",
    "NotExecutor", "NotOwner", "IntentExpired", "BadSignature", "NonceUsed",
    "WrongState", "TooLate", "TooEarly", "AlreadyRated", "InsufficientBalance",
    "FeeOnTransferUnsupported", "NotTreasury", "BadAction", "BadStars",
    "InsufficientAllowance",
  ]) {
    it(`${denial} from Book leaves the nonce unused and does not fall back`, async () => {
      fakeChain.faults.voucherDenied = denial;
      await expect(sendBookAction(key, calls.book)).rejects.toThrow(denial);
      expect(fakeChain.transactions.size).toBe(0);
    });
  }
  it("with voucher disabled the existing TargetedSponsor path is used", async () => {
    Object.assign(config, { voucherSponsor: undefined });
    const hash = await sendBookAction(key, calls.cancel);
    const tx = parse53(fakeChain.transactions.get(hash.toLowerCase())!.raw!);
    expect(tx.payer.toLowerCase()).toBe(config.customerSponsor.toLowerCase());
    expect(tx.payerData).toBe("0x");
  });
  it("relay failure falls back and signs with TargetedSponsor", async () => {
    fakeChain.faults.voucherRelayError = true;
    const hash = await sendBookAction(key, calls.cancel);
    const tx = parse53(fakeChain.transactions.get(hash.toLowerCase())!.raw!);
    expect(tx.payer.toLowerCase()).toBe(config.customerSponsor.toLowerCase());
    expect(tx.payerData).toBe("0x");
  });
  it("willPay false blocks broadcast", async () => {
    fakeChain.faults.sponsorWillPayFalse = true;
    await expect(sendBookAction(key, calls.rate)).rejects.toThrow("PreflightBlocked:VoucherSponsorWillPayFalse");
    expect(fakeChain.transactions.size).toBe(0);
  });
});
