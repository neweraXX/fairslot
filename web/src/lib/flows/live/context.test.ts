import { describe, expect, it } from "vitest";
import { config } from "../../../config";
import { buildEvidenceContext } from "./context";

describe("buildEvidenceContext", () => {
  it("uses the deployment's fixed code hashes, not whatever code is on chain now", async () => {
    const owner = "0x0000000000000000000000000000000000000001" as const;
    const context = await buildEvidenceContext(owner, { eventName: "Booked" });
    expect(context.expectedBookCodeHash).toBe(config.bookCodeHash);
    expect(context.expectedTokenCodeHash).toBe(config.tokenCodeHash);
    expect(config.bookCodeHash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(config.tokenCodeHash).toMatch(/^0x[0-9a-f]{64}$/);
  });
});
