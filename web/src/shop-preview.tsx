import React from "react";
import { createRoot } from "react-dom/client";
import { ShopMain } from "./screens/ShopMain";
import type { Slot } from "./ui/format";
import { FairSlotMark } from "./components/FairSlotMark";
import "./style.css";

const now = Math.floor(Date.now() / 1800000) * 1800;
const state = new URLSearchParams(location.search).get("state") ?? "open";
const slots: Slot[] = [1, 2, 3, 4].flatMap((room) =>
  (state === "booked" && room === 1 ? [-2, -1] : room === 4 ? []
    : state === "singular" && room === 1 ? [3] : [3, 4, 5, 6]).map((index) => {
    const start = now + index * 1800;
    return {
      id: `room-${room}`, room: `Treatment room ${room}`, start, end: start + 1800,
      cancelBy: start - 1200, offerHash: `0x${"a".repeat(64)}`,
    };
  }),
);
createRoot(document.getElementById("root")!).render(<React.StrictMode>
  <div className="app-shell"><header className="topbar"><a className="brand" href="#/">
    <FairSlotMark className="brand-mark" />FairSlot</a>
    <span className="network"><span className="network-dot" /> Pharos Atlantic testnet</span>
    <a className="button button-secondary topbar-judge" href="#/judge">Judge view</a></header>
    <main className="layout"><div className="shop-screen"><ShopMain headingRef={() => {}}
      slots={["empty", "error", "waking"].includes(state) ? [] : slots}
      loading={["loading", "waking"].includes(state)} wakingAttempt={state === "waking" ? 2 : null}
      relayError={state === "error"} headStale={state === "stale"} slotTaken={state === "taken"}
      onBegin={() => {}} /></div></main>
  </div>
</React.StrictMode>);
