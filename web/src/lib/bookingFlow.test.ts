import { describe, expect, it } from "vitest";
import {
  bookingFlow,
  cancelFlow,
  type FlowEvent,
  type FlowState,
} from "./bookingFlow";

const unchanged: Array<[string, FlowState["step"], FlowEvent]> = [
  ["idle ignores offer valid", "idle", { type: "OFFER_VALID" }],
  ["idle ignores key ready", "idle", { type: "KEY_READY" }],
  ["idle ignores claim", "idle", { type: "CLAIMED" }],
  ["idle ignores permit", "idle", { type: "PERMIT_SIGNED" }],
  ["idle ignores intent", "idle", { type: "INTENT_SIGNED" }],
  ["idle ignores preflight", "idle", { type: "PREFLIGHT_OK" }],
  ["idle ignores broadcast", "idle", { type: "BROADCAST", hash: "0x01" }],
  [
    "idle ignores receipt",
    "idle",
    { type: "RECEIPT_MATCHED", bookingId: "0x02" },
  ],
  [
    "offer verification ignores duplicate start",
    "verifyingOffer",
    { type: "START" },
  ],
  [
    "offer verification ignores key ready",
    "verifyingOffer",
    { type: "KEY_READY" },
  ],
  [
    "offer verification ignores premature claim",
    "verifyingOffer",
    { type: "CLAIMED" },
  ],
  [
    "offer verification ignores permit",
    "verifyingOffer",
    { type: "PERMIT_SIGNED" },
  ],
  [
    "offer verification ignores intent",
    "verifyingOffer",
    { type: "INTENT_SIGNED" },
  ],
  [
    "offer verification ignores preflight",
    "verifyingOffer",
    { type: "PREFLIGHT_OK" },
  ],
  [
    "offer verification ignores broadcast",
    "verifyingOffer",
    { type: "BROADCAST", hash: "0x01" },
  ],
  [
    "offer verification ignores receipt",
    "verifyingOffer",
    { type: "RECEIPT_MATCHED", bookingId: "0x02" },
  ],
  [
    "session setup ignores intent",
    "ensuringSessionKey",
    { type: "INTENT_SIGNED" },
  ],
  [
    "session setup ignores broadcast",
    "ensuringSessionKey",
    { type: "BROADCAST", hash: "0x01" },
  ],
  ["claim step ignores intent", "claim", { type: "INTENT_SIGNED" }],
  [
    "claim step ignores receipt",
    "claim",
    { type: "RECEIPT_MATCHED", bookingId: "0x02" },
  ],
  ["permit step ignores claim", "permit", { type: "CLAIMED" }],
  ["permit step ignores preflight", "permit", { type: "PREFLIGHT_OK" }],
  ["intent step ignores permit", "bookIntent", { type: "PERMIT_SIGNED" }],
  [
    "intent step ignores broadcast",
    "bookIntent",
    { type: "BROADCAST", hash: "0x01" },
  ],
  ["preflight ignores permit", "preflight", { type: "PERMIT_SIGNED" }],
  [
    "preflight ignores receipt",
    "preflight",
    { type: "RECEIPT_MATCHED", bookingId: "0x02" },
  ],
  [
    "sending ignores receipt before hash",
    "sending",
    { type: "RECEIPT_MATCHED", bookingId: "0x02" },
  ],
  [
    "confirming ignores second broadcast",
    "confirming",
    { type: "BROADCAST", hash: "0x01" },
  ],
  [
    "confirmed ignores new broadcast",
    "confirmed",
    { type: "BROADCAST", hash: "0x01" },
  ],
  [
    "failed ignores receipt",
    "failed",
    { type: "RECEIPT_MATCHED", bookingId: "0x02" },
  ],
];
describe("bookingFlow guards", () => {
  for (const [name, step, event] of unchanged)
    it(name, () => {
      const initial: FlowState = { step };
      expect(bookingFlow(initial, event)).toEqual(initial);
    });
  const errors = [
    "UserRejected",
    "Unauthorized",
    "ChainNotAdded",
    "RelayBusy",
    "PreflightBlocked",
    "SPONSOR_DECLINED",
    "APPROVED_APP_REVERT",
    "TIMEOUT",
    "UNKNOWN",
    "OfferExpired",
    "SlotTaken",
    "AccountChanged",
  ] as const;
  for (const reason of errors)
    it(`records ${reason} without inventing a hash`, () => {
      const result = bookingFlow(
        { step: "preflight", selectedOffer: "room-1" },
        { type: "FAIL", reason },
      );
      expect(result.step).toBe("failed");
      expect(result.reason).toBe(reason);
      expect(result.hash).toBeUndefined();
    });
  it("advances only after a valid offer", () =>
    expect(
      bookingFlow({ step: "verifyingOffer" }, { type: "OFFER_VALID" }).step,
    ).toBe("ensuringSessionKey"));
  it("advances only after session key setup", () =>
    expect(
      bookingFlow({ step: "ensuringSessionKey" }, { type: "KEY_READY" }).step,
    ).toBe("claim"));
  it("moves to permit after claim receipt", () =>
    expect(bookingFlow({ step: "claim" }, { type: "CLAIMED" }).step).toBe(
      "permit",
    ));
  it("moves to booking intent after permit", () =>
    expect(
      bookingFlow({ step: "permit" }, { type: "PERMIT_SIGNED" }).step,
    ).toBe("bookIntent"));
  it("moves to preflight after owner intent", () =>
    expect(
      bookingFlow({ step: "bookIntent" }, { type: "INTENT_SIGNED" }).step,
    ).toBe("preflight"));
  it("moves to sending only after successful preflight", () =>
    expect(
      bookingFlow({ step: "preflight" }, { type: "PREFLIGHT_OK" }).step,
    ).toBe("sending"));
  it("stores the broadcast hash before confirming", () =>
    expect(
      bookingFlow({ step: "sending" }, { type: "BROADCAST", hash: "0x1234" })
        .hash,
    ).toBe("0x1234"));
  it("confirms only after matching receipt evidence", () =>
    expect(
      bookingFlow(
        { step: "confirming", hash: "0x1234" },
        { type: "RECEIPT_MATCHED", bookingId: "0xabcd" },
      ).step,
    ).toBe("confirmed"));
});

describe("cancelFlow guards", () => {
  const now = 1000n,
    end = 2000n,
    owner = "0x1111111111111111111111111111111111111111";
  const cases: Array<[string, Parameters<typeof cancelFlow>[0], boolean]> = [
    [
      "funded owner before deadline",
      { state: "FUNDED", owner, currentOwner: owner, now, cancelBy: end },
      true,
    ],
    [
      "cancelled booking",
      { state: "CANCELLED", owner, currentOwner: owner, now, cancelBy: end },
      false,
    ],
    [
      "shop cancelled booking",
      {
        state: "SHOP_CANCELLED",
        owner,
        currentOwner: owner,
        now,
        cancelBy: end,
      },
      false,
    ],
    [
      "settled booking",
      { state: "SETTLED", owner, currentOwner: owner, now, cancelBy: end },
      false,
    ],
    [
      "different connected owner",
      {
        state: "FUNDED",
        owner,
        currentOwner: "0x2222222222222222222222222222222222222222",
        now,
        cancelBy: end,
      },
      false,
    ],
    [
      "missing connected owner",
      { state: "FUNDED", owner, now, cancelBy: end },
      false,
    ],
    [
      "deadline equality",
      { state: "FUNDED", owner, currentOwner: owner, now: end, cancelBy: end },
      false,
    ],
    [
      "after deadline",
      {
        state: "FUNDED",
        owner,
        currentOwner: owner,
        now: end + 1n,
        cancelBy: end,
      },
      false,
    ],
    [
      "before deadline by one second",
      {
        state: "FUNDED",
        owner,
        currentOwner: owner,
        now: end - 1n,
        cancelBy: end,
      },
      true,
    ],
    [
      "owner compare is case insensitive",
      {
        state: "FUNDED",
        owner: owner.toUpperCase().replace("0X", "0x"),
        currentOwner: owner,
        now,
        cancelBy: end,
      },
      true,
    ],
    [
      "unknown current state",
      {
        state: "unknown" as "FUNDED",
        owner,
        currentOwner: owner,
        now,
        cancelBy: end,
      },
      false,
    ],
    [
      "zero cancel deadline",
      { state: "FUNDED", owner, currentOwner: owner, now: 0n, cancelBy: 0n },
      false,
    ],
    [
      "zero current time before positive deadline",
      { state: "FUNDED", owner, currentOwner: owner, now: 0n, cancelBy: 1n },
      true,
    ],
    [
      "empty owner",
      { state: "FUNDED", owner: "", currentOwner: owner, now, cancelBy: end },
      false,
    ],
    [
      "empty connected address",
      { state: "FUNDED", owner, currentOwner: "", now, cancelBy: end },
      false,
    ],
    [
      "FUNDED state owner with deadline expired",
      {
        state: "FUNDED",
        owner,
        currentOwner: owner,
        now: 5000n,
        cancelBy: 4999n,
      },
      false,
    ],
    [
      "FUNDED state owner with deadline still ahead",
      {
        state: "FUNDED",
        owner,
        currentOwner: owner,
        now: 4998n,
        cancelBy: 4999n,
      },
      true,
    ],
    [
      "mixed case connected address",
      {
        state: "FUNDED",
        owner,
        currentOwner:
          "0X1111111111111111111111111111111111111111" as `0x${string}`,
        now,
        cancelBy: end,
      },
      true,
    ],
    [
      "FUNDED state requires exact owner",
      {
        state: "FUNDED",
        owner,
        currentOwner: "0x1111111111111111111111111111111111111112",
        now,
        cancelBy: end,
      },
      false,
    ],
    [
      "nonfunded state ignores matching owner",
      { state: "SETTLED", owner, currentOwner: owner, now: 0n, cancelBy: end },
      false,
    ],
  ];
  for (const [name, input, expected] of cases)
    it(name, () => expect(cancelFlow(input)).toBe(expected));
});
