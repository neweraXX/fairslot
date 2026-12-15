import { describe, expect, it } from "vitest";
import { parseRoute } from "./router";
describe("hash router", () => {
  it("routes the empty hash to shop", () =>
    expect(parseRoute("")).toEqual({ name: "home" }));
  it("routes slash to shop", () =>
    expect(parseRoute("#/")).toEqual({ name: "home" }));
  it("decodes booking IDs", () =>
    expect(parseRoute("#/booking/0xabc%2Fdef")).toEqual({
      name: "booking",
      id: "0xabc/def",
    }));
  it("routes shop statistics placeholder", () =>
    expect(parseRoute("#/shop")).toEqual({ name: "shop" }));
  it("routes judge placeholder", () =>
    expect(parseRoute("#/judge")).toEqual({ name: "judge" }));
  it("routes development state page", () =>
    expect(parseRoute("#/__states/4001")).toEqual({
      name: "states",
      state: "4001",
    }));
  it("does not interpret unrelated fragments as routes", () =>
    expect(parseRoute("#/unknown")).toEqual({ name: "home" }));
  it("does not treat incomplete booking URL as a booking", () =>
    expect(parseRoute("#/booking")).toEqual({ name: "home" }));
  it("supports encoded long booking IDs", () =>
    expect(parseRoute(`#/booking/${"a".repeat(64)}`).name).toBe("booking"));
  it("does not expose nested unknown paths", () =>
    expect(parseRoute("#/shop/anything")).toEqual({ name: "shop" }));
});
