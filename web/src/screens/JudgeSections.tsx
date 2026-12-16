import { Badge, Card } from "../components/ui";
import { ResultCopyField } from "../components/ResultCopyField";
import { config } from "../config";
import type { Attempt, MeasurementSummary, Replay } from "../lib/attempts";
import { formatPros, formatSusd } from "../ui/format";

export const github = "https://github.com/neweraXX/fairslot/blob/main/";
const verify = 'docker run --rm -v "$PWD":/work -w /work ' +
  '-e RPC_URL=https://atlantic.dplabs-internal.com node:22-bookworm ' +
  'npm run cli -- verify --evidence sdk/test/fixtures/atlantic-0x53-txs.json';

export function percentOver(measurement: MeasurementSummary): string {
  const self = BigInt(measurement.selfPaySystemFeeMedianWei);
  if (self === 0n) return "unknown";
  const precision = measurement.scenario === "cold" ? 100n : 1000n;
  const scaled = (BigInt(measurement.systemFeeMedianWei) - self) * precision;
  const rounded = (scaled + self / 2n) / self;
  return `${Number(rounded) / Number(precision / 100n)}%`;
}

export function reservationRatio(measurement: MeasurementSummary): string {
  const fee = BigInt(measurement.systemFeeMedianWei);
  if (fee === 0n) return "unknown";
  const tenths = (BigInt(measurement.reservationMedianWei) * 10n + fee / 2n) / fee;
  return `${(Number(tenths) / 10).toFixed(1)}×`;
}

function MeasurementSource({ measurement }: { measurement: MeasurementSummary }) {
  return <p className="metric-source">{measurement.scenario} · {measurement.date} · N={measurement.n}
    {" · "}<a href={`${github}${measurement.sourceFile}`} target="_blank" rel="noreferrer">Source data</a>
  </p>;
}

export function JudgeMeasurement({ measurements, pair }: {
  measurements: MeasurementSummary[]; pair: Attempt[];
}) {
  const warm = measurements.find((item) => item.scenario === "warm");
  return <>
    <p className="lead">{warm ? `The customer paid ${formatPros(warm.customerProsWei)} PROS. ` +
      `The system paid ${percentOver(warm)} more than self-pay ` +
      `(${warm.scenario}, N=${warm.n}, ${warm.date}).` : "Measurement unavailable."}</p>
    {warm && <MeasurementSource measurement={warm} />}
    <div className="metric-grid" aria-label="Evidence metrics">
      <Card className="metric-card"><h2>Customer PROS</h2>
        <strong className="metric-value">{warm ? formatPros(warm.customerProsWei) : "unknown"}</strong>
        <span className="metric-unit">PROS</span>
        {warm && <MeasurementSource measurement={warm} />}
        {pair[0] && <a href={`${github}${pair[0].source}`}>Web E2E source</a>}
      </Card>
      <Card className="metric-card"><h2>System cost vs self-pay</h2>
        {measurements.map((item) => <div className="metric-branch" key={item.scenario}>
          <span>{item.scenario}</span><strong className="metric-value">+{percentOver(item)}</strong>
          <MeasurementSource measurement={item} />
        </div>)}
      </Card>
      <Card className="metric-card"><h2>Reservation vs real fee</h2>
        <strong className="metric-value">{warm ? reservationRatio(warm) : "unknown"}</strong>
        {warm && <MeasurementSource measurement={warm} />}
      </Card>
    </div>
  </>;
}

export function RecordedPair({ pair, replays, copied, onCopy }: {
  pair: Attempt[]; replays: Record<string, Replay>; copied: string;
  onCopy: (value: string) => void;
}) {
  return <section aria-labelledby="pair-title"><h2 id="pair-title">Book → cancel · web E2E</h2>
    <p className="fine-print">Recorded 16 Dec 2026. Open for review; no wallet needed.</p>
    <div className="receipt-pair">{pair.map((attempt) => {
      const current = replays[attempt.id];
      return <Card key={attempt.id} className="receipt-card">
        <h3>{attempt.action === "book" ? "Book" : "Cancel"}</h3>
        <ResultCopyField label={`${attempt.action} hash`} value={attempt.hash}
          copied={copied} onCopy={onCopy} />
        <a href={`${config.explorerUrl}/tx/${attempt.hash}`} target="_blank" rel="noreferrer">View on Pharosscan</a>
        <dl className="evidence-facts">
          <div><dt>Owner O</dt><dd>{attempt.owner}</dd></div>
          <div><dt>Sender K</dt><dd>{attempt.sender}</dd></div>
          <div><dt>Designated payer</dt><dd>{attempt.payer ?? "unknown"}</dd></div>
          <div><dt>O PROS before → after</dt>
            <dd>{formatPros(attempt.ownerProsBefore)} → {formatPros(attempt.ownerProsAfter)}</dd></div>
          {current?.tokenBefore != null && current.tokenAfter != null &&
            <div><dt>O sUSD before → after</dt>
              <dd>{formatSusd(current.tokenBefore)} → {formatSusd(current.tokenAfter)}</dd></div>}
          <div><dt>Recorded receipt</dt>
            <dd>{attempt.expectedStatus === 1 ? "success" : "reverted"} · block {attempt.blockNumber}</dd></div>
        </dl>
        <p className="replay-state">Re-read from chain: {current ? <Badge>{current.validity}</Badge> : "not checked"}
          {current?.syncedBlock != null && ` · synced to block ${current.syncedBlock}`}</p>
        {current && <p className="fine-print">{current.reason}</p>}
        <a href={`${github}${attempt.source}`} target="_blank" rel="noreferrer">Recorded source</a>
      </Card>;
    })}</div>
  </section>;
}

export function Reproduce({ copied, onCopy }: { copied: string; onCopy: (value: string) => void }) {
  return <Card className="reproduce-card"><h2>Reproduce</h2>
    <p>Run from the repository root with Docker and an Atlantic RPC connection.</p>
    <ResultCopyField label="Docker command" value={verify} copied={copied}
      onCopy={onCopy} abbreviate={false} />
    <a href={`${github}SUBMISSION_PROOF.md`} target="_blank" rel="noreferrer">Submission proof</a>
  </Card>;
}
