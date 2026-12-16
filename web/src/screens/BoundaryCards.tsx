import { Badge } from "../components/ui";
import { ResultCopyField } from "../components/ResultCopyField";
import { config } from "../config";
import type { AttemptsManifest, BoundaryAttempt, Replay } from "../lib/attempts";
import { github } from "./JudgeSections";

const groups = [
  { title: "Identity isolation", ids: ["challenge-01-c-spoof", "challenge-01-a-tamper", "b-control"] },
  { title: "Fee policy and quota", ids: ["challenge-02-app-revert"] },
];

function BoundaryCard({ attempt, current, copied, onCopy }: {
  attempt: BoundaryAttempt; current?: Replay; copied: string; onCopy: (value: string) => void;
}) {
  return <section className="card boundary-card">
    <h4>{attempt.action}</h4>
    <ResultCopyField label="Transaction hash" value={attempt.hash} copied={copied} onCopy={onCopy} />
    <a href={`${config.explorerUrl}/tx/${attempt.hash}`} target="_blank" rel="noreferrer">View on Pharosscan</a>
    <p>Recorded receipt: <Badge>{attempt.expectedStatus === 1 ? "success" : "reverted"}</Badge></p>
    <p>Preview decision: <strong>{attempt.decision}</strong></p>
    <p className="fine-print">Input {attempt.inputSelector} · block {attempt.blockNumber}</p>
    <p>Re-read from chain: {current ? <Badge>{current.validity}</Badge> : "not checked"}
      {current?.syncedBlock != null && ` · synced to block ${current.syncedBlock}`}</p>
    <a href={`${github}${attempt.source}`} target="_blank" rel="noreferrer">Recorded source</a>
  </section>;
}

export function BoundaryCards({ manifest, replays, copied, onCopy }: {
  manifest: AttemptsManifest; replays: Record<string, Replay>; copied: string;
  onCopy: (value: string) => void;
}) {
  return <section aria-labelledby="boundary-title"><h2 id="boundary-title">Boundary checks</h2>
    {groups.map((group) => <section key={group.title}>
      <h3>{group.title}</h3><div className="boundary-grid">{group.ids.map((id) => {
        const attempt = manifest.boundary.find((row) => row.id === id);
        return attempt && <BoundaryCard key={id} attempt={attempt} current={replays[id]}
          copied={copied} onCopy={onCopy} />;
      })}</div>
    </section>)}
    <section><h3>Preflight · not broadcast</h3><div className="boundary-grid">
      {manifest.unbroadcast.map((item) => <section className="card boundary-card" key={item.id}>
        <h4>{item.action}</h4><p>Transaction: <strong>not broadcast</strong></p>
        <p>Outcome: <Badge>BLOCK</Badge></p>
        <dl className="evidence-facts">
          <div><dt>Input</dt><dd>{item.input}</dd></div>
          <div><dt>Block</dt><dd>{item.block}</dd></div>
          <div><dt>Decision</dt><dd>{item.decision}</dd></div>
        </dl>
        <a href={`${github}evidence/boundary-2026-12-15T12-43-47-657Z.json`}
          target="_blank" rel="noreferrer">Preflight source</a>
      </section>)}</div>
    </section>
  </section>;
}
