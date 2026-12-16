import { useEffect, useRef, useState } from "react";
import { Button } from "../components/ui";
import { readShopStats, type ShopStats } from "../lib/shopStats";
import { navigate } from "../router";
import { StatsCards } from "./StatsCards";

function StatsSkeleton() {
  return <div className="stats-skeleton" aria-hidden="true">
    <div><span /><span /><span /><span /></div>
    <div><span /><span /><span /><span /></div>
    <div><span /><span /><span /><span /></div>
  </div>;
}

export function ShopStatistics({ headingRef, readStats = readShopStats }: {
  headingRef: (node: HTMLHeadingElement | null) => void;
  readStats?: typeof readShopStats;
}) {
  const [stats, setStats] = useState<ShopStats | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [progress, setProgress] = useState("");
  const started = useRef(false);
  function refresh() {
    setLoading(true);
    setError(false);
    setStats(null);
    setProgress("");
    readStats((scanned, latest) => setProgress(`Scanned to block ${scanned} of ${latest}`))
      .then(setStats).catch(() => setError(true))
      .finally(() => setLoading(false));
  }
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    refresh();
  }, []);
  return <section className="full-column statistics-page">
    <button className="back-link" onClick={() => navigate("")}>Back to shop</button>
    <div className="stats-header">
      <div>
        <h1 ref={headingRef} tabIndex={-1}>Lumen Spa statistics</h1>
        <p className="lead">Reconstructed in your browser from Book contract events.</p>
      </div>
      <Button variant="secondary" onClick={refresh} disabled={loading}>Refresh</Button>
    </div>
    <p className="stats-sync" role="status" aria-live="polite">
      {loading ? progress || "Scanning Book events in 1,000-block ranges…" :
        error ? "Sync incomplete · block unknown" : `Synced to block ${stats?.syncedTo ?? "unknown"}`}
    </p>
    {error && <div className="stats-error" role="alert">
      <div><strong>Could not read all events</strong><p>Statistics are unknown until every range is read.</p></div>
      <Button variant="secondary" onClick={refresh}>Retry</Button>
    </div>}
    {loading ? <StatsSkeleton /> : <StatsCards stats={stats} />}
    <a className="stats-judge" href="#/judge">How do I know this is real? Judge view</a>
  </section>;
}
