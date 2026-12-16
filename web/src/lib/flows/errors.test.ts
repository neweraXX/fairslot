import { describe, expect, it } from "vitest";
import { classifyFlowError } from "./errors";

describe("flow error codes and transaction hashes", () => {
  it("does not mistake 429 inside an application-revert hash for an HTTP error", () => {
    const result = classifyFlowError(new Error(`APPROVED_APP_REVERT:0x${"a".repeat(10)}429${"b".repeat(51)}`));
    expect(result.reason).toBe("APPROVED_APP_REVERT");
  });
  it("does not mistake 503 inside a revert hash for an HTTP error", () => {
    const result = classifyFlowError(new Error(`APPROVED_APP_REVERT:0x${"a".repeat(10)}503${"b".repeat(51)}`));
    expect(result.reason).toBe("APPROVED_APP_REVERT");
  });
  it("does not mistake 4001 in a hash for wallet rejection", () => {
    const result = classifyFlowError(new Error(`SPONSOR_DECLINED:0x${"a".repeat(10)}4001${"b".repeat(50)}`));
    expect(result.reason).toBe("SPONSOR_DECLINED");
  });
  it("recognizes a standalone 429 response code", () => {
    expect(classifyFlowError(new Error("Relay HTTP 429")).reason).toBe("RelayBusy");
  });
  it("recognizes a standalone 4001 wallet code", () => {
    expect(classifyFlowError(new Error("Wallet error 4001")).reason).toBe("UserRejected");
  });
  it("carries the transaction hash of a failure after broadcast in the state", () => {
    const hash = `0x${"c".repeat(64)}`;
    expect(classifyFlowError(new Error(`TIMEOUT:${hash}`))).toMatchObject({ reason: "TIMEOUT", hash });
    expect(classifyFlowError(new Error(`SPONSOR_DECLINED:${hash}`))).toMatchObject({ hash });
  });
  it("has no hash on a failure before broadcast", () => {
    expect(classifyFlowError(new Error("SlotTaken"))).not.toHaveProperty("hash");
  });
});
