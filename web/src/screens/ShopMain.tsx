import { Button, Card } from "../components/ui";
import { IS_MOCK } from "../config";
import { formatTime, type Slot } from "../ui/format";

export function ShopMain({ headingRef, slots, loading, relayError, onBegin }: {
  headingRef: (node: HTMLHeadingElement | null) => void;
  slots: Slot[];
  loading: boolean;
  relayError: boolean;
  onBegin: (slot: Slot) => void;
}) {
  return <section className="shop-column">
    <h1 ref={headingRef} tabIndex={-1}>Lumen Spa: reserve a treatment room</h1>
    <p className="promise">
      Reserve with a 5 sUSD deposit. Cancel before the deadline to get the
      full deposit back. Network fees are sponsored while the sponsor is
      available — you don't need gas tokens.
    </p>
    <div className="section-title">
      <div>
        <h2>Available times</h2>
        <span className="muted">Times shown in {Intl.DateTimeFormat().resolvedOptions().timeZone}</span>
      </div>
      <Button variant="ghost" onClick={() => location.reload()}>Refresh</Button>
    </div>
    {IS_MOCK && <div className="mock-notice">Mock mode. Offers and receipts stay in memory.</div>}
    <ShopSlots slots={slots} loading={loading} relayError={relayError} onBegin={onBegin} />
    <Card className="policy-card">
      <h3>Deposit and cancellation</h3>
      <p>Cancel before the stated deadline to receive the full 5 sUSD deposit back.
        A 3% platform fee applies only after the service is completed.</p>
      <p>Network fees are sponsored while the sponsor is available.</p>
    </Card>
    <a className="evidence-link" href="#/shop">Shop statistics</a>
    <p><a className="evidence-link" href="#/judge">How do I know this is real?</a></p>
  </section>;
}

function ShopSlots({ slots, loading, relayError, onBegin }: {
  slots: Slot[];
  loading: boolean;
  relayError: boolean;
  onBegin: (slot: Slot) => void;
}) {
  if (relayError) return <div className="inline-error">
    <strong>Setup service is unavailable.</strong>
    <span>Retry in a moment to load verified offers.</span>
    <Button variant="secondary" onClick={() => location.reload()}>Retry</Button>
  </div>;
  if (loading) return <div className="skeleton-list" aria-label="Loading available times">
    <div /><div /><div />
  </div>;
  if (slots.length === 0) return <div className="empty-state">
    <h3>No times are available right now</h3>
    <ul>
      <li>Another guest may have booked these rooms.</li>
      <li>New offers appear when the setup service wakes.</li>
      <li>Refresh to check for an updated list.</li>
    </ul>
    <Button variant="secondary" onClick={() => location.reload()}>Refresh times</Button>
  </div>;
  return <div className="slot-list">{slots.map((slot) => <Card className="slot-row" key={slot.id + slot.start}>
    <div className="slot-meta">
      <div className="slot-time">{formatTime(slot.start)}</div>
      <div className="muted">{slot.room}, 30 minutes</div>
      <div className="cancel-line">Free cancellation until {formatTime(slot.cancelBy)}</div>
    </div>
    <Button onClick={() => onBegin(slot)}>Reserve, 5 sUSD deposit</Button>
  </Card>)}</div>;
}
