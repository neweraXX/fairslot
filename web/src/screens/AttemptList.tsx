import { config } from "../config";
import type { Attempt, Replay } from "../lib/attempts";

export function AttemptList({ attempts, replays }: {
  attempts: Attempt[];
  replays: Record<string, Replay>;
}) {
  return <ul className="attempt-list">{attempts.map((attempt) => {
    const current = replays[attempt.id];
    return <li key={attempt.id}>
      <strong>{attempt.action}</strong> · block {attempt.blockNumber} ·
      {" "}<a href={`${config.explorerUrl}/tx/${attempt.hash}`} target="_blank" rel="noreferrer">
        {attempt.hash.slice(0, 12)}…</a>
      <dl className="attempt-facts">
        <div><dt>Evidence</dt><dd>{current?.validity ?? "recorded; not re-read"}</dd></div>
        <div><dt>Type</dt><dd>0x53</dd></div>
        <div><dt>Designated payer</dt><dd>{attempt.payer ?? "unknown"}</dd></div>
        <div><dt>Receipt status</dt><dd>
          {current?.status ?? (attempt.expectedStatus ? "0x1 recorded" : "0x0 recorded")}
        </dd></div>
        <div><dt>Classifier</dt><dd>{current?.classifier ?? "not re-read"}</dd></div>
        <div><dt>Fee</dt><dd>{current?.feeWei ? `${current.feeWei} wei` : "unknown"}</dd></div>
        <div><dt>O PROS N−1 / N</dt><dd>
          {current?.ownerBefore ?? attempt.ownerProsBefore} / {current?.ownerAfter ?? attempt.ownerProsAfter}
        </dd></div>
      </dl>
    </li>;
  })}</ul>;
}
