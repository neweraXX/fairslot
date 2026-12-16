import { useState } from "react";
import { Badge, Button } from "../components/ui";
import { ResultCopyField } from "../components/ResultCopyField";
import { config } from "../config";
import type { Attempt, Replay } from "../lib/attempts";
import { github } from "./JudgeSections";

export function AttemptList({ attempts, replays, copied, onCopy }: {
  attempts: Attempt[]; replays: Record<string, Replay>; copied: string;
  onCopy: (value: string) => void;
}) {
  const [filter, setFilter] = useState("All");
  const classifiers = ["All", ...new Set(attempts.map((item) =>
    replays[item.id]?.classifier ?? "Not re-read"))];
  const active = classifiers.includes(filter) ? filter : "All";
  const visible = attempts.filter((item) => active === "All" ||
    (replays[item.id]?.classifier ?? "Not re-read") === active);
  return <section aria-labelledby="attempts-title"><h2 id="attempts-title">Recorded attempts</h2>
    <p className="fine-print">The 10 Dec app smoke run remains available here.
      Classifier appears after a chain read.</p>
    <div className="filter-row" role="group" aria-label="Filter by classifier">
      {classifiers.map((name) => <Button type="button" key={name}
        variant={active === name ? "primary" : "secondary"}
        aria-pressed={active === name} onClick={() => setFilter(name)}>{name}</Button>)}
    </div>
    <ul className="attempt-list">{visible.map((attempt) => {
      const current = replays[attempt.id];
      return <li className="card" key={attempt.id}>
        <h3>{attempt.action}</h3>
        <ResultCopyField label={`${attempt.id} hash`} value={attempt.hash}
          copied={copied} onCopy={onCopy} />
        <a href={`${config.explorerUrl}/tx/${attempt.hash}`}
          target="_blank" rel="noreferrer">View on Pharosscan</a>
        <p>Recorded receipt: <Badge>{attempt.expectedStatus === 1 ? "success" : "reverted"}</Badge>
          {" · "}block {attempt.blockNumber}</p>
        <p>Classifier: <Badge>{current?.classifier ?? "Not re-read"}</Badge></p>
        <p>Re-read from chain: {current ? <Badge>{current.validity}</Badge> : "not checked"}
          {current?.syncedBlock != null && ` · synced to block ${current.syncedBlock}`}</p>
        <a href={`${github}${attempt.source}`} target="_blank" rel="noreferrer">Recorded source</a>
      </li>;
    })}</ul>
  </section>;
}
