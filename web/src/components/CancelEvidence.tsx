import type { TxEvidence } from "@sdk/evidence";
import type { Hex } from "viem";
import { Badge, Button, Card } from "./ui";

export function CancelEvidence({
  hash,
  evidence,
  copied,
  onCopy,
}: {
  hash: Hex;
  evidence: TxEvidence;
  copied: string;
  onCopy: (value: string) => void;
}) {
  const cancelled = evidence.events?.find(
    (event) => event.name === "CustomerCancelled",
  );
  return (
    <Card aria-label="Cancellation refund evidence">
      <Badge>Refund confirmed</Badge>
      <h3>Cancellation receipt</h3>
      <p>Receipt status: {evidence.status === 1 ? "success" : "unknown"}</p>
      <p>
        CustomerCancelled event: {cancelled ? "verified" : "not found"}
      </p>
      <p>
        O sUSD before: {evidence.ownerTokenBalanceBefore ?? "unknown"}
      </p>
      <p>O sUSD after: {evidence.ownerTokenBalanceAfter ?? "unknown"}</p>
      <p>Payer: {evidence.payerField ?? "unknown"}</p>
      <p>Fee attribution: {evidence.attributionLabel ?? evidence.feeAttribution}</p>
      <div className="mono-copy">
        <code>{hash}</code>
        <Button
          variant="ghost"
          aria-label="Copy cancellation transaction hash"
          onClick={() => onCopy(hash)}
        >
          {copied === hash ? "Copied" : "Copy"}
        </Button>
      </div>
    </Card>
  );
}
