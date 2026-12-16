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
  return <div className="result-copy-field">
    <span className="result-field-label">{label}</span>
    <div className="result-copy-value">
      <code title={value ?? undefined}>{value ? (abbreviate ? shortValue(value) : value) : "unknown"}</code>
      {value && <Button variant="ghost" aria-label={`Copy ${label.toLowerCase()}`}
        onClick={() => onCopy(value)}><Copy size={15} aria-hidden="true" />
        {copied === value ? "Copied" : "Copy"}</Button>}
    </div>
  </div>;
}
