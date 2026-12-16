import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Slot } from "../ui/format";
import { ShopMain } from "./ShopMain";

const now = Math.floor(Date.now() / 1000);
const slot = (room: number, offset: number): Slot => ({
  id: `room-${room}`,
  room: `Treatment room ${room}`,
  start: now + offset,
  end: now + offset + 1800,
  cancelBy: now + offset - 1200,
  offerHash: `0x${"a".repeat(64)}`,
});
const slots = [slot(1, 7200), slot(1, 9000), slot(1, 300), slot(2, 7200), slot(3, 300)];
const props = () => ({
  headingRef: () => {}, slots, loading: false, relayError: false,
  onBegin: vi.fn(), onRefresh: vi.fn(),
});
afterEach(cleanup);

describe("Shop time picker", () => {
  it("selects and deselects a time with one shared Reserve action", async () => {
    const user = userEvent.setup();
    render(<ShopMain {...props()} />);
    const reserve = screen.getByRole("button", { name: "Reserve" });
    const time = screen.getAllByRole("button", { name: /, Treatment room 1/ })[1]!;
    expect(reserve).toBeDisabled();
    expect(screen.getByText("Pick a time first")).toBeInTheDocument();
    await user.click(time);
    expect(time).toHaveAttribute("aria-pressed", "true");
    expect(reserve).toBeEnabled();
    await user.click(time);
    expect(time).toHaveAttribute("aria-pressed", "false");
    expect(reserve).toBeDisabled();
  });

  it("moves focus with arrows and selects with Enter or Space", async () => {
    const user = userEvent.setup();
    render(<ShopMain {...props()} />);
    const times = screen.getAllByRole("button", { name: /, Treatment room 1/ }).slice(1);
    times[0]!.focus();
    await user.keyboard("{ArrowRight}{Enter}");
    expect(times[1]).toHaveFocus();
    expect(times[1]).toHaveAttribute("aria-pressed", "true");
    await user.keyboard(" ");
    expect(times[1]).toHaveAttribute("aria-pressed", "false");
  });

  it("switches rooms and disables rooms without open times", async () => {
    const user = userEvent.setup();
    render(<ShopMain {...props()} />);
    expect(screen.getByRole("radio", { name: /Treatment room 3/ })).toBeDisabled();
    expect(screen.getByRole("radio", { name: /Treatment room 4/ })).toBeDisabled();
    await user.click(screen.getByRole("radio", { name: /Treatment room 2/ }));
    expect(screen.getByRole("radio", { name: /Treatment room 2/ })).toHaveAttribute("aria-checked", "true");
    expect(screen.getAllByRole("button", { name: /, Treatment room 2/ })).toHaveLength(1);
  });

  it("shows a stale time as unavailable in an otherwise open room", () => {
    render(<ShopMain {...props()} />);
    const times = screen.getAllByRole("button", { name: /, Treatment room 1/ });
    expect(times).toHaveLength(3);
    expect(times[0]).toBeDisabled();
  });

  it("keeps the chosen slot when refreshed data contains its key", async () => {
    const user = userEvent.setup();
    const values = props();
    const view = render(<ShopMain {...values} />);
    await user.click(screen.getAllByRole("button", { name: /, Treatment room 1/ })[1]!);
    view.rerender(<ShopMain {...values} loading slots={[...slots]} />);
    view.rerender(<ShopMain {...values} slots={[...slots]} />);
    await user.click(screen.getByRole("button", { name: "Reserve" }));
    expect(values.onBegin).toHaveBeenCalledWith(expect.objectContaining({ start: slots[0]!.start }));
  });

  it("shows loading, relay error and empty states", async () => {
    const user = userEvent.setup();
    const values = props();
    const view = render(<ShopMain {...values} loading />);
    expect(screen.getByLabelText("Loading available times")).toBeInTheDocument();
    view.rerender(<ShopMain {...values} relayError />);
    expect(screen.getByRole("alert")).toHaveTextContent("Setup service is unavailable");
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(values.onRefresh).toHaveBeenCalled();
    view.rerender(<ShopMain {...values} slots={[]} />);
    expect(screen.getByText("No open times right now")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reserve" })).toBeDisabled();
  });
});
