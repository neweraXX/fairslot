import { useEffect, useState } from "react";
import { Button } from "../components/ui";
import { config } from "../config";
import { readShopStats, type ShopStats } from "../lib/shopStats";
import { navigate } from "../router";
import { StatsCards } from "./StatsCards";

export function ShopStatistics({ headingRef }: {
  headingRef: (node: HTMLHeadingElement | null) => void;
}) {
  const [stats, setStats] = useState<ShopStats | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [progress, setProgress] = useState("");
  function refresh() {
    setLoading(true);
    setError("");
    setStats(null);
    setProgress("");
    readShopStats((scanned, latest) => setProgress(`Scanned to block ${scanned} of ${latest}`))
      .then(setStats).catch((cause) => setError(String(cause)))
      .finally(() => setLoading(false));
  }
  useEffect(refresh, []);
  return (
    <section className="full-column statistics-page">
      <button className="back-link" onClick={() => navigate("")}>Back to shop</button>
      <h1 ref={headingRef} tabIndex={-1}>Lumen Spa statistics</h1>
      <p className="lead">Bookings, reviews and deposits from FairSlot Book events.</p>
      <p className="fine-print">Shop {config.statsShopAddress} ·{" "}
        <a href="https://github.com/neweraXX/fairslot/blob/main/sdk/test/fixtures/app-smoke-1.json"
          target="_blank" rel="noreferrer">Recorded shop source</a>
      </p>
      <Button variant="secondary" onClick={refresh} disabled={loading}>
        {loading ? "Reading events…" : "Refresh chain data"}
      </Button>
      <p role="status" aria-live="polite">
        {loading ? progress || "Scanning Book events in 1,000-block ranges…" :
          error ? "Chain data unavailable: unknown" : `Synced to block ${stats?.syncedTo ?? "unknown"}`}
      </p>
      {error && <p role="alert">Could not read all events. Retry to get complete statistics. {error}</p>}
      <StatsCards stats={stats} />
      <p className="fine-print">These figures are reconstructed in this browser from chain logs.</p>
      <a href="#/judge">How do I know this is real?</a>
    </section>
  );
}
