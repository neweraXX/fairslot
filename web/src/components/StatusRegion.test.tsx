import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { TxEvidence } from "@sdk/evidence";
import { StatusRegion } from "./StatusRegion";
import type { FlowState } from "../lib/flows/types";

const hash = `0x${"ab".repeat(32)}` as `0x${string}`;
const evidence = (eventName: string, overrides: Partial<TxEvidence> = {}) => ({
  status: 1, validity: "VALID", eventStatus: "MATCHED", events: [{ name: eventName }], ...overrides,
}) as unknown as TxEvidence;
const show = (flow: FlowState) => render(<StatusRegion flow={flow} />);

afterEach(cleanup);

describe("the global status region for each confirmed flow", () => {
  it("announces a verified cancellation as a confirmed refund, not as unknown", () => {
    show({ step: "confirmed", hash, evidence: evidence("CustomerCancelled") });
    expect(screen.getByRole("status")).toHaveTextContent("Refund confirmed.");
  });
  it("announces a verified rating", () => {
    show({ step: "confirmed", hash, evidence: evidence("Rated") });
    expect(screen.getByRole("status")).toHaveTextContent("Rating recorded.");
  });
  it("announces a verified booking", () => {
    show({ step: "confirmed", hash, evidence: evidence("Booked") });
    expect(screen.getByRole("status")).toHaveTextContent(/booking confirmed\./i);
  });
  it("stays unknown when a confirmed flow has no verified matching event", () => {
    show({ step: "confirmed", hash, evidence: evidence("CustomerCancelled", { validity: "INVALID" }) });
    expect(screen.getByRole("status")).toHaveTextContent("Confirmation unknown.");
  });
  it("stays unknown when a confirmed flow has no evidence at all", () => {
    show({ step: "confirmed", hash });
    expect(screen.getByRole("status")).toHaveTextContent("Confirmation unknown.");
  });
});
