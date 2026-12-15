import { Copy, ExternalLink } from "lucide-react";
import { Badge, Button, Card } from "../components/ui";
import { config } from "../config";
import { navigate } from "../router";

export function JudgeView({
  headingRef,
  copied,
  onCopy,
}: {
  headingRef: (node: HTMLHeadingElement | null) => void;
  copied: string;
  onCopy: (value: string) => void;
}) {
  return (
    <section className="full-column">
      <button className="back-link" onClick={() => navigate("")}>Back to shop</button>
      <h1 ref={headingRef} tabIndex={-1}>Transaction evidence</h1>
      <p className="lead">
        Evidence for completed bookings is shown with each booking result.
      </p>
      <Card>
        <Badge>Network</Badge>
        <h2>Pharos Atlantic testnet</h2>
        <p>Evidence is available after a verified transaction receipt.</p>
        <a
          href={`${config.explorerUrl}/address/${config.book}`}
          target="_blank"
          rel="noreferrer"
        >
          Open FairSlot Book on Pharosscan <ExternalLink size={14} />
        </a>
        <div className="mono-copy">
          <code>{config.book}</code>
          <Button
            variant="ghost"
            aria-label="Copy Book contract address"
            onClick={() => onCopy(config.book)}
          >
            <Copy size={16} />
            {copied === config.book ? "Copied" : "Copy"}
          </Button>
        </div>
      </Card>
    </section>
  );
}
