import { useState } from "react";
import { shortValue } from "../ui/format";

export function SummaryRow({
  label,
  value,
  mono = false,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const copyable = mono && /^0x[0-9a-fA-F]{40,}$/.test(value);
  const display = copyable ? shortValue(value) : value;
  return (
    <div className="summary-row">
      <dt>{label}</dt>
      <dd className={mono ? "mono" : ""}>
        {display}
        {copyable && (
          <button
            className="summary-copy"
            aria-label={`Copy ${label}`}
            onClick={async () => {
              await navigator.clipboard?.writeText(value);
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            }}
          >
            {copied ? "Copied" : "Copy"}
          </button>
        )}
      </dd>
    </div>
  );
}
