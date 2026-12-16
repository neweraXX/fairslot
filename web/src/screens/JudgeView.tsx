import { useEffect, useState } from "react";
import { Button, Card } from "../components/ui";
import { loadAttempts, replayAttempt, replayBoundary, type AttemptsManifest, type Replay } from "../lib/attempts";
import { navigate } from "../router";
import { FlowDiagram } from "./FlowDiagram";
import { AttemptList } from "./AttemptList";
import { BoundaryCards } from "./BoundaryCards";
import { JudgeMeasurement, RecordedPair, Reproduce } from "./JudgeSections";

export const deployedCommit = (sha: string | undefined) => sha?.slice(0, 7) || "dev";

export function JudgeView({ headingRef, copied, onCopy }: {
  headingRef: (node: HTMLHeadingElement | null) => void;
  copied: string;
  onCopy: (value: string) => void;
}) {
  const [manifest, setManifest] = useState<AttemptsManifest | null>(null);
  const [error, setError] = useState("");
  const [replays, setReplays] = useState<Record<string, Replay>>({});
  const [reading, setReading] = useState(false);
  useEffect(() => {
    loadAttempts().then(setManifest).catch((cause) => setError(String(cause)));
  }, []);
  async function reread() {
    if (!manifest) return;
    setReading(true);
    const results = await Promise.all([
      ...[...manifest.liveAttempts, ...manifest.attempts].map(async (attempt) =>
        [attempt.id, await replayAttempt(attempt)] as const),
      ...manifest.boundary.map(async (attempt) => [attempt.id, await replayBoundary(attempt)] as const),
    ]);
    setReplays(Object.fromEntries(results));
    setReading(false);
  }
  const pair = manifest?.liveAttempts.filter((item) =>
    item.action === "book" || item.action === "cancel") ?? [];
  return (
    <section className="full-column evidence-page">
      <button className="back-link" onClick={() => navigate("")}>Back to shop</button>
      <h1 ref={headingRef} tabIndex={-1}>Evidence</h1>
      {manifest && <JudgeMeasurement measurements={manifest.measurements} pair={pair} />}
      <Card>
        <h2>What you are looking at</h2>
        <ol className="three-steps">
          <li>Owner O signs the booking and cancellation intent.</li>
          <li>Session key K broadcasts a type 0x53 transaction.</li>
          <li>The designated sponsor pays network fees when approved; O uses 0 PROS.</li>
        </ol>
      </Card>
      {error && <p role="alert">Manifest unavailable: {error}</p>}
      {!manifest && !error && <p role="status">Loading recorded attempts…</p>}
      {manifest && <RecordedPair pair={pair} replays={replays} copied={copied} onCopy={onCopy} />}
      <Button onClick={reread} disabled={!manifest || reading}>
        {reading ? "Reading chain…" : "Re-read from chain"}</Button>
      <p className="fine-print" role="status" aria-live="polite">
        {reading ? "Checking receipts, canonical blocks, events and balances…" :
          Object.keys(replays).length ? "Current chain read complete." :
            "Recorded data shown; current chain not checked."}
      </p>
      <FlowDiagram />
      {manifest && <BoundaryCards manifest={manifest} replays={replays} copied={copied} onCopy={onCopy} />}
      {manifest && <AttemptList attempts={manifest.attempts} replays={replays}
        copied={copied} onCopy={onCopy} />}
      <Reproduce copied={copied} onCopy={onCopy} />
      <footer className="evidence-footer">
        <span>Deployed commit {deployedCommit(import.meta.env.VITE_COMMIT_SHA)}</span>
        <a className="button button-primary" href="#/">Try it yourself</a>
      </footer>
    </section>
  );
}
