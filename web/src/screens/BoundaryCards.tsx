import { config } from "../config";
import type { BoundaryAttempt, Replay } from "../lib/attempts";

export function BoundaryCards({ attempts, replays }: {
  attempts: BoundaryAttempt[];
  replays: Record<string, Replay>;
}) {
  return <div className="boundary-grid">{attempts.map((attempt) => {
    const current = replays[attempt.id];
    return <section className="card" key={attempt.id}>
      <h3>{attempt.action}</h3>
      <dl className="evidence-facts">
        <div><dt>Hash</dt><dd><a href={`${config.explorerUrl}/tx/${attempt.hash}`}
          target="_blank" rel="noreferrer">{attempt.hash}</a></dd></div>
        <div><dt>Block / input</dt><dd>{attempt.blockNumber} / {attempt.inputSelector}</dd></div>
        <div><dt>Preview decision</dt><dd>{attempt.decision} (recorded)</dd></div>
        <div><dt>Receipt</dt><dd>{current?.status ?? `0x${attempt.expectedStatus} recorded`}</dd></div>
        <div><dt>Current evidence</dt><dd>{current?.validity ?? "not re-read"}</dd></div>
        <div><dt>Designated payer</dt><dd>{attempt.payer}</dd></div>
        <div><dt>Fee</dt><dd>{current?.feeWei ? `${current.feeWei} wei` : "unknown"}</dd></div>
      </dl>
      <a href={`https://github.com/neweraXX/fairslot/blob/main/${attempt.source}`}
        target="_blank" rel="noreferrer">Recorded boundary source</a>
      <p className="fine-print">{current?.reason ?? "Current chain not checked."}</p>
    </section>;
  })}</div>;
}
