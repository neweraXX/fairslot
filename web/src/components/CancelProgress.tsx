import { useEffect, useRef, useState } from "react";
import { Button, Card } from "./ui";
import { ResultCopyField } from "./ResultCopyField";
import type { FlowState } from "../lib/flows/types";

const stage = (flow: FlowState): number => flow.step === "confirming" ? 2
  : flow.step === "sending" ? 1 : 0;

export function CancelProgress({ flow, copied, onCopy, onRetry, onCheck }: {
  flow: FlowState; copied: string; onCopy: (value: string) => void;
  onRetry: () => void; onCheck: () => void;
}) {
  const [retryIn, setRetryIn] = useState<number | null>(null);
  const retries = useRef(0);
  useEffect(() => {
    if (flow.step !== "failed" || flow.reason !== "RelayBusy" ||
      flow.hash || retries.current >= 3) return;
    const parsed = Number(flow.message?.match(/retry.after[:=\s]+(\d+)/i)?.[1] ?? 5);
    const seconds = Math.min(30, Math.max(1, parsed));
    setRetryIn(seconds);
    const interval = window.setInterval(() => setRetryIn((value) => Math.max(0, (value ?? 1) - 1)), 1000);
    const timer = window.setTimeout(() => { retries.current += 1; onRetry(); }, seconds * 1000);
    return () => { clearInterval(interval); clearTimeout(timer); setRetryIn(null); };
  }, [flow, onRetry]);
  if (flow.step === "idle" || flow.step === "confirmed") return null;
  const failed = flow.step === "failed";
  const labels = ["Sign cancellation", "Send transaction", "Confirm refund"];
  const current = stage(flow);
  const message = failed ? flow.reason === "UserRejected" ? "You declined the signature."
    : flow.reason === "AccountChanged" ? "Account changed; start again."
      : flow.reason === "RelayBusy" ? "Setup service busy. Retrying shortly."
        : flow.reason === "UNKNOWN" || flow.reason === "TIMEOUT" ? "Confirmation unknown."
          : flow.message ?? "Cancellation could not be completed."
    : labels[current] + "…";
  return <Card className="manage-progress" aria-label="Cancellation progress">
    <h2>Cancellation progress</h2>
    <p role="status" className={failed ? "manage-progress-error" : "manage-progress-status"}>{message}</p>
    <ol className="manage-stepper">
      {labels.map((label, index) => <li key={label}
        className={index < current ? "is-done" : index === current && !failed ? "is-active" : ""}>
        <span className="step-mark" aria-hidden="true">{index < current ? "✓" : index + 1}</span>
        {label}</li>)}
    </ol>
    {flow.hash && <ResultCopyField label="Transaction hash" value={flow.hash}
      copied={copied} onCopy={onCopy} />}
    {failed && <div className="manage-recovery">
      {flow.reason === "UserRejected" && !flow.hash &&
        <Button variant="secondary" onClick={onRetry}>Sign again</Button>}
      {flow.reason === "RelayBusy" && !flow.hash && <span>{retryIn === null
        ? "Automatic retry limit reached." : `Retrying in ${retryIn} s`}</span>}
      {(flow.reason === "UNKNOWN" || flow.reason === "TIMEOUT" || !!flow.hash) &&
        <Button variant="secondary" onClick={onCheck}>Check status</Button>}
      {flow.reason === "AccountChanged" && !flow.hash &&
        <Button variant="secondary" onClick={onRetry}>Start again</Button>}
    </div>}
  </Card>;
}
