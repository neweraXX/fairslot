import { Button, Card } from "../components/ui";
import type { OfferCheck } from "../hooks/useOfferChecks";

export function OfferCheckCard({ checks, onPick, showAction = true }: {
  checks: OfferCheck[]; onPick: () => void; showAction?: boolean;
}) {
  const failed = checks.some((check) => check.status === "failed");
  return <Card className="confirm-check-card"><h2>Offer checks</h2>
    <ul className="confirm-checks">{checks.map((check) => <li key={check.label}
      className={`is-${check.status}`}>
      <span aria-hidden="true">{check.status === "passed" ? "✓" : check.status === "failed" ? "!" : "…"}</span>
      <span>{check.label}<small>{check.status === "failed" ? check.detail
        : check.status === "checking" ? "Checking…" : "Passed"}</small></span>
    </li>)}</ul>
    {failed && showAction && <Button variant="secondary" onClick={onPick}>Pick another time</Button>}
  </Card>;
}
