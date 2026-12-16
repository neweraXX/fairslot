import { describe, expect, it } from "vitest";
import { DEMO_OFFER_POLICY } from "@sdk/offer-policy";
import { config } from "./config";

describe("offer terms", () => {
  it("web config uses the same terms the relay signs (shared policy)", () => {
    expect(config.feeBps).toBe(DEMO_OFFER_POLICY.feeBps);
    expect(config.deposit).toBe(DEMO_OFFER_POLICY.deposit);
    expect(config.resources).toEqual(DEMO_OFFER_POLICY.resources);
  });
});
