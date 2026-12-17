import { useState } from "react";
import { Copy } from "lucide-react";
import { Button } from "./ui";
import { shortValue } from "../ui/format";

export function ResultCopyField({ label, value, copied, onCopy, abbreviate = true }: {
  label: string;
  value?: string | null;
  copied: string;
  onCopy: (value: string) => void;
  abbreviate?: boolean;
}) {
  const [feedback, setFeedback] = useState<"" | "Copied" | "Copy failed">("");
  async function copyValue() {
    if (!value) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(value);
      try { await onCopy(value); } catch { /* Clipboard write above already succeeded. */ }
      setFeedback("Copied");
    } catch { setFeedback("Copy failed"); }
  }
  return <div className="result-copy-field">
    <span className="result-field-label">{label}</span>
    <div className="result-copy-value">
      <code title={value ?? undefined}>{value ? (abbreviate ? shortValue(value) : value) : "unknown"}</code>
      {value && <Button variant="ghost" aria-label={`Copy ${label.toLowerCase()}`}
        onClick={() => void copyValue()}><Copy size={15} aria-hidden="true" />
        {feedback || (copied === value ? "Copied" : "Copy")}</Button>}
    </div>
    {feedback && <span className="sr-status" role="status" aria-live="polite">{feedback}</span>}
  </div>;
}
