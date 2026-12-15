import { Card } from "../components/ui";
import { config } from "../config";
import type { Attempt, Replay } from "../lib/attempts";
import { formatUnits } from "viem";

const source = "https://github.com/neweraXX/fairslot/blob/main/";
const verify = 'docker run --rm -v "$PWD":/work -w /work ' +
  '-e RPC_URL=https://atlantic.dplabs-internal.com node:22-bookworm ' +
  'npm run cli -- verify --evidence sdk/test/fixtures/atlantic-0x53-txs.json';
const susd = (value: string | null) => value === null ? "unknown" : formatUnits(BigInt(value), 6);

export function RecordedPair({ pair, replays }: {
  pair: Attempt[];
  replays: Record<string, Replay>;
}) {
  return <>
    <h2>Recorded book → cancel pair</h2>
    <p className="fine-print">Recorded on 10 Dec 2026. Re-read checks the current chain; no wallet is needed.</p>
    <div className="receipt-pair">{pair.map((attempt) => <Card key={attempt.id}>
      <h3>{attempt.action === "book" ? "Book: 5 sUSD held" : "Cancel: 5 sUSD refunded"}</h3>
      <dl className="evidence-facts">
        <div><dt>Receipt</dt><dd><a href={`${config.explorerUrl}/tx/${attempt.hash}`}
          target="_blank" rel="noreferrer">{attempt.hash}</a></dd></div>
        <div><dt>Block</dt><dd>{attempt.blockNumber}</dd></div>
        <div><dt>Owner O</dt><dd>{attempt.owner}</dd></div>
        <div><dt>Sender K</dt><dd>{attempt.sender}</dd></div>
        <div><dt>Designated payer</dt><dd>{attempt.payer ?? "unknown"}</dd></div>
        <div><dt>O PROS N−1 / N</dt><dd>{attempt.ownerProsBefore} / {attempt.ownerProsAfter}</dd></div>
        <div><dt>Recorded status</dt><dd>{attempt.expectedStatus === 1 ? "success" : "reverted"}</dd></div>
        <div><dt>Current chain</dt><dd>{replays[attempt.id]?.validity ?? "not re-read"}</dd></div>
        {replays[attempt.id] && <>
          <div><dt>O sUSD N−1 / N</dt><dd>
            {susd(replays[attempt.id].tokenBefore)} / {susd(replays[attempt.id].tokenAfter)} sUSD
          </dd></div>
          <div><dt>Fee / classifier</dt><dd>
            {replays[attempt.id].feeWei ?? "unknown"} wei / {replays[attempt.id].classifier}
          </dd></div>
        </>}
      </dl>
      <a href={`${source}${attempt.source}`} target="_blank" rel="noreferrer">Recorded evidence</a>
      {" · "}<a href={`${source}${attempt.rawSource}`} target="_blank" rel="noreferrer">Raw RPC fixture</a>
      <p className="fine-print">{replays[attempt.id]?.reason ?? "Balance snapshots recorded in fixture."}</p>
    </Card>)}</div>
  </>;
}

export function JudgeMeasurement() {
  return <>
    <h2>Cold measurement · N=10 per branch</h2>
    <div className="table-scroll"><table>
      <thead><tr><th scope="col">Metric</th><th scope="col">Sponsored</th><th scope="col">Self-pay</th></tr></thead>
      <tbody>
        <tr><th scope="row">Customer PROS / cycle</th><td>0</td><td>0.000486</td></tr>
        <tr><th scope="row">System PROS / cycle</th><td>0.000612</td><td>0.000507</td></tr>
        <tr><th scope="row">Complete cycles</th><td>10 / 10</td><td>10 / 10</td></tr>
        <tr><th scope="row">Sponsor quota reserved</th><td>0.00194 PROS</td><td>—</td></tr>
      </tbody>
    </table></div>
    <p>System cost is +21% for sponsored cycles. The sponsor reserves about 3.2× the actual fee.</p>
    <p className="fine-print">Rounded from median wei values in the measurement. Quota is a reservation upper bound.</p>
    <a href={`${source}evidence/measure-2026-12-10T09-03-54-703Z.md`}
      target="_blank" rel="noreferrer">Measurement source and conditions</a>
    <h2>Reproduce the evidence</h2>
    <p>Run from the repository root with Docker and an Atlantic RPC connection:</p>
    <code className="command-line">{verify}</code>
  </>;
}
