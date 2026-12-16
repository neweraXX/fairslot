import { describe, expect, it } from "vitest";
import { formatPros, formatSusd, formatWei } from "./format";

describe("evidence amount formatting", () => {
  it("formats six-decimal sUSD units without floating point", () => {
    expect(formatSusd("5000000")).toBe("5");
    expect(formatSusd("45000001")).toBe("45.000001");
    expect(formatSusd(0n)).toBe("0");
    expect(formatSusd("9007199254740993123456")).toBe("9007199254740993.123456");
  });
  it("formats PROS from wei and K balances in wei", () => {
    expect(formatPros("1000000000000000000")).toBe("1");
    expect(formatPros("1")).toBe("0.000000000000000001");
    expect(formatPros("0")).toBe("0");
    expect(formatWei("1")).toBe("1 wei");
    expect(formatWei("1234567")).toBe("1,234,567 wei");
  });
  it("keeps missing or invalid evidence unknown", () => {
    for (const value of [null, undefined, "", "not a number", "-1"]) {
      expect(formatSusd(value)).toBe("unknown");
      expect(formatPros(value)).toBe("unknown");
      expect(formatWei(value)).toBe("unknown");
    }
  });
});
