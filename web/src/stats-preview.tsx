import React from "react";
import { createRoot } from "react-dom/client";
import { FairSlotMark } from "./components/FairSlotMark";
import { ShopStatistics } from "./screens/ShopStatistics";
import type { ShopStats } from "./lib/shopStats";
import "./style.css";

const state = new URLSearchParams(location.search).get("state") ?? "data";
const data: ShopStats = {
  syncedTo: 34300241n, reviews: 12, stars: [0, 1, 2, 3, 6], average: 4.1666667,
  reviewsAfterShopCancellation: 2, bookings: 31, customerCancellations: 3,
  shopCancellations: 1, held: 45_000_000n, refunded: 20_000_000n,
  settledToShop: 95_000_000n, platformFees: 5_000_000n,
  withdrawn: 70_000_000n, feesWithdrawn: 3_000_000n,
};
const empty: ShopStats = { ...data, reviews: 0, stars: [0, 0, 0, 0, 0], average: null,
  reviewsAfterShopCancellation: 0, bookings: 0, customerCancellations: 0,
  shopCancellations: 0, held: 0n, refunded: 0n, settledToShop: 0n,
  platformFees: 0n, withdrawn: 0n, feesWithdrawn: 0n };
const readStats = async (progress?: (scanned: bigint, latest: bigint) => void): Promise<ShopStats> => {
  if (state === "loading") {
    progress?.(34299000n, 34300241n);
    return new Promise<ShopStats>(() => {});
  }
  if (state === "error") throw new Error("Preview partial read");
  return state === "empty" ? empty : data;
};

createRoot(document.getElementById("root")!).render(<React.StrictMode>
  <div className="app-shell"><header className="topbar"><a className="brand" href="#/">
    <FairSlotMark className="brand-mark" />FairSlot</a>
    <span className="network"><span className="network-dot" /> Pharos Atlantic testnet</span>
    <a className="button button-secondary topbar-judge" href="#/judge">Judge view</a></header>
    <main className="layout"><ShopStatistics headingRef={() => {}} readStats={readStats} /></main>
  </div>
</React.StrictMode>);
