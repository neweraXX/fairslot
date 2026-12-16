// Single source of truth for the demo shop's offer terms. The relay signs offers with these
// values and the web app verifies them against the same constants (verifyOffer), so a value
// that differs between the two would make every offer fail with FEE_BPS_MISMATCH or similar.
export const DEMO_OFFER_POLICY = {
  slotSeconds: 1800n,
  deposit: 5_000_000n,
  feeBps: 300,
  resources: ["room-1", "room-2", "room-3", "room-4"],
} as const;
