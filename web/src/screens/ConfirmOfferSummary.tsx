import { Copy, Shield, ShieldCheck } from "lucide-react";
import type { Address } from "viem";
import { Badge, Button, Card } from "../components/ui";
import { SummaryRow } from "../components/SummaryRow";
import { config } from "../config";
import type { OfferCheck } from "../hooks/useOfferChecks";
import type { Slot } from "../ui/format";
import { formatTime } from "../ui/format";

const walletNote = "Your wallet will show an offerHash; it is the fingerprint of the details above.";
const emailNote = (deposit: string) => `Confirm signs with your email wallet: demo tokens if needed, exactly ${deposit}`
  + " as a deposit, and this booking. No extra wallet pop-ups."
  + " The offerHash below is the fingerprint of the details above.";

export function ConfirmOfferSummary({ slot, sessionKeyAddress, checks, copied, onCopy,
  walletKind, sent = false, showOfferHash = true }: {
  slot: Slot; sessionKeyAddress: Address | null; checks: OfferCheck[];
  copied: string; onCopy: (value: string) => void; walletKind?: string;
  sent?: boolean; showOfferHash?: boolean;
}) {
  const deposit = slot.offer ? `${Number(slot.offer.deposit) / 1_000_000} sUSD` : "unknown";
  const fee = slot.offer ? `${slot.offer.feeBps / 100}% of deposit after service` : "unknown";
  const passed = checks.every((check) => check.status === "passed");
  const failed = checks.some((check) => check.status === "failed");
  return <Card className="summary-card confirm-summary">
    <div className="summary-head"><div>
      <Badge>{sent ? "Checked before sending" : passed ? "Offer verified"
        : failed ? "Offer needs attention" : "Checking offer"}</Badge>
      <h2>Lumen Spa</h2>
    </div>{passed ? <ShieldCheck size={22} aria-hidden="true" />
      : <Shield size={22} aria-hidden="true" />}</div>
    <dl className="summary-list">
      <SummaryRow label="Service" value={slot.room} />
      <SummaryRow label="Date and time" value={formatTime(slot.start)} />
      <SummaryRow label="Deposit" value={deposit} />
      <SummaryRow label="Free cancellation until" value={formatTime(slot.cancelBy)} />
      <SummaryRow label="Platform fee" value={fee} />
      <SummaryRow label="Book contract" value={config.book} mono />
      <SummaryRow label="Session key (K)" value={sessionKeyAddress ?? "Created when setup begins"} mono />
    </dl>
    {showOfferHash && <><p className="fine-print">{walletKind === "privy" ? emailNote(deposit) : walletNote}</p>
      <div className="mono-copy"><code>{slot.offerHash}</code>
        <Button variant="ghost" onClick={() => onCopy(slot.offerHash)} aria-label="Copy offer hash">
          <Copy size={16} />{copied === slot.offerHash ? "Copied" : "Copy"}
        </Button>
      </div></>}
  </Card>;
}
