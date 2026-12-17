import { useEffect, useRef, type KeyboardEvent } from "react";
import { CalendarDays, Check, Clock3, Coins, Globe2, RotateCw, Sparkles } from "lucide-react";
import { Badge, Button } from "../components/ui";
import { FairSlotMark } from "../components/FairSlotMark";
import { RoomIcon } from "../components/RoomIcon";
import { SpaArt } from "../components/SpaArt";
import { IS_MOCK } from "../config";
import { bookingTime, dayLabel, localTimeZone, shortTime, slotCanReserve, slotKey, type Slot } from "../ui/format";

const roomNames = [1, 2, 3, 4].map((number) => `Treatment room ${number}`);

export function ShopBreadcrumb() {
  return <div className="shop-heading"><FairSlotMark className="fairslot-mark" />
    <span>FairSlot <span className="shop-heading-divider">/</span> Shop</span></div>;
}

export function ShopInfo({ headingRef, loading }: {
  headingRef: (node: HTMLHeadingElement | null) => void; loading: boolean;
}) {
  return <div className="shop-info">
    <SpaArt className="shop-art" />
    <div className="shop-identity"><span className="lumen-mark" aria-hidden="true">L</span>
      <div><strong>Lumen Spa</strong><Badge>Demo shop</Badge></div></div>
    <h1 ref={headingRef} tabIndex={-1}>Treatment room</h1>
    <p className="shop-duration"><Clock3 size={17} /> 30 minutes</p>
    <p className="shop-promise">Reserve with a 5 sUSD deposit. Cancel before the deadline for a full refund.</p>
    <div className="shop-facts">
      <p><Coins size={17} /> <span>5 sUSD deposit, refundable</span></p>
      <p><CalendarDays size={17} /> <span>Free cancellation until the time shown for each slot</span></p>
      <p><Sparkles size={17} /> <span>Network fees sponsored</span></p>
      <p><Globe2 size={17} /> <span>{localTimeZone()}</span></p>
    </div>
    {IS_MOCK && <p className="shop-demo-note">Mock mode · Offers and receipts stay in memory.</p>}
    {loading && <div className="shop-info-skeleton" aria-hidden="true"><span /><span /><span /></div>}
  </div>;
}

export function RoomPanel({ available, room, loading, known, onChoose }: {
  available: Slot[]; room: string | null; loading: boolean;
  known: boolean; onChoose: (name: string) => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (window.innerWidth >= 768 || !room) return;
    const list = listRef.current;
    const selected = list?.querySelector<HTMLElement>(".is-selected");
    if (list && selected) {
      list.scrollLeft += selected.getBoundingClientRect().left - list.getBoundingClientRect().left;
    }
  }, [room, loading]);
  function moveRoom(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1
      : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    const names = roomNames.filter((name) => available.some((slot) => slot.room === name));
    if (!names.length) return;
    event.preventDefault();
    const next = names[(names.indexOf(room ?? "") + step + names.length) % names.length]!;
    onChoose(next);
    (event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"))
      [names.indexOf(next)]?.focus();
  }
  return <div className="shop-rooms">
    <div className="shop-section-heading"><div><span className="shop-step">01</span><h2>Choose a room</h2></div></div>
    {loading ? <div className="room-skeleton" aria-hidden="true"><span /><span /><span /><span /></div> :
    <div className="room-list" ref={listRef} role="radiogroup" aria-label="Treatment room" onKeyDown={moveRoom}>
      {roomNames.map((name) => {
        const count = available.filter((slot) => slot.room === name).length;
        return <button key={name} type="button" role="radio" aria-checked={room === name}
          className={`room-option${room === name ? " is-selected" : ""}`} disabled={!count || !known}
          onClick={() => onChoose(name)}>
          <span className="room-option-main"><RoomIcon room={name} /><strong>{name}</strong>
            {room === name && <Check className="room-check" size={18} aria-hidden="true" />}</span>
          <span className="room-count">
            {!known ? "Unknown" : count ? `${count} ${count === 1 ? "time" : "times"} left` : "Fully booked"}
          </span>
        </button>;
      })}
    </div>}
    <p className="room-hint">Choose a room to see its available times.</p>
  </div>;
}

export function TimesPanel({ current, available, loading, relayError, wakingAttempt, headStale,
  selectedKey, onSelect, onRefresh }: {
  current: Slot[]; available: Slot[]; loading: boolean; relayError: boolean;
  wakingAttempt: number | null; headStale: boolean;
  selectedKey: string | null; onSelect: (key: string | null) => void; onRefresh?: () => void | Promise<void>;
}) {
  const gridRef = useRef<HTMLDivElement>(null);
  const dates = [...new Set(current.map((slot) => new Date(slot.start * 1000).toDateString()))];
  function moveTime(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1
      : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    const buttons = [...(gridRef.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0 || !buttons.length) return;
    event.preventDefault();
    buttons[(index + step + buttons.length) % buttons.length]?.focus();
  }
  return <div className="shop-times">
    <div className="shop-section-heading"><div><span className="shop-step">02</span><h2>Pick a time</h2></div>
      <Button variant="ghost" className="shop-refresh" onClick={() => void onRefresh?.()} aria-label="Refresh times">
        <RotateCw size={16} /> Refresh
      </Button></div>
    {loading ? <>{wakingAttempt && <p className="shop-waking" role="status">
      Waking the setup service… Attempt {wakingAttempt} of 3
    </p>}<div className="shop-state-art" aria-hidden="true"><SpaArt /></div>
      <div className="shop-skeleton" aria-label="Loading available times">
      <span /><span /><span /><span /><span /><span />
    </div></> : relayError ? <div className="shop-message" role="alert">
      <div className="shop-state-art" aria-hidden="true"><SpaArt /></div>
      <strong>Setup service is unavailable.</strong><p>Could not load available times.</p>
      <Button variant="secondary" onClick={() => void onRefresh?.()}>Retry</Button>
    </div> : headStale ? <div className="shop-message" role="alert">
      <strong>Chain data is stale; refresh</strong><p>Refresh the list before reserving.</p>
      <Button variant="secondary" onClick={() => void onRefresh?.()}>Refresh the list</Button>
    </div> : !available.length ? <div className="shop-message">
      <div className="shop-state-art" aria-hidden="true"><SpaArt /></div>
      <strong>No open times right now</strong><p>Check again for new offers.</p>
      <Button variant="secondary" onClick={() => void onRefresh?.()}>Retry</Button>
    </div> : <div className="time-groups" ref={gridRef} onKeyDown={moveTime}>
      {dates.map((date) => <div className="time-group" key={date}>
        <h3>{dayLabel(current.find((slot) => new Date(slot.start * 1000).toDateString() === date)!.start)}</h3>
        <div className="time-grid">{current.filter((slot) =>
          new Date(slot.start * 1000).toDateString() === date).map((slot) =>
          <button key={slotKey(slot)} type="button" className="time-option"
            aria-pressed={selectedKey === slotKey(slot)} disabled={!slotCanReserve(slot)}
            aria-label={`${shortTime(slot.start)}, ${slot.room}`}
            onClick={() => onSelect(selectedKey === slotKey(slot) ? null : slotKey(slot))}>
            {shortTime(slot.start)}
          </button>)}</div>
      </div>)}
    </div>}
  </div>;
}

export function SummaryBar({ selected, ready, selectedKey, loading, headStale, onBegin }: {
  selected?: Slot; ready: boolean; selectedKey: string | null; loading: boolean;
  headStale: boolean; onBegin: (slot: Slot) => void;
}) {
  return <div className="shop-summary">
    <div className="shop-summary-copy"><span className="shop-summary-label">Your booking</span>
      {ready && selected ? <><strong>{selected.room} · {bookingTime(selected.start)}</strong>
        <span className="shop-summary-detail">5 sUSD deposit · Free cancellation until {shortTime(selected.cancelBy)}
          · Network fee sponsored</span>
      </> : <strong>{headStale || selectedKey && !loading ? "Refresh the list" : "Pick a time to continue"}</strong>}
    </div>
    <div className="shop-summary-action">
      <Button disabled={!ready} onClick={() => selected && onBegin(selected)}>Reserve</Button>
      {!ready && <span>{headStale || selectedKey && !loading ? "Refresh the list" : "Pick a time first"}</span>}
    </div>
  </div>;
}
