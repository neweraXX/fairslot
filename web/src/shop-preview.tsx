import React from "react";
import { createRoot } from "react-dom/client";
import { ShopMain } from "./screens/ShopMain";
import type { Slot } from "./ui/format";
import "./style.css";

const now = Math.floor(Date.now() / 1800000) * 1800;
const state = new URLSearchParams(location.search).get("state") ?? "open";
const slots: Slot[] = [1, 2, 3, 4].flatMap((room) =>
  (state === "booked" && room === 1 ? [-2, -1] : room === 4 ? [] : [3, 4, 5, 6]).map((index) => {
    const start = now + index * 1800;
    return {
      id: `room-${room}`, room: `Treatment room ${room}`, start, end: start + 1800,
      cancelBy: start - 1200, offerHash: `0x${"a".repeat(64)}`,
    };
  }),
);
createRoot(document.getElementById("root")!).render(<React.StrictMode>
  <div className="app-shell"><header className="topbar"><a className="brand" href="#/">FairSlot</a>
    <span className="network"><span className="network-dot" /> Pharos Atlantic testnet</span></header>
    <main className="layout"><div className="shop-screen"><ShopMain headingRef={() => {}}
      slots={["empty", "error"].includes(state) ? [] : slots} loading={state === "loading"}
      relayError={state === "error"} onBegin={() => {}} /></div></main>
  </div>
</React.StrictMode>);
