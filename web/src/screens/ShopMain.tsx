import { useEffect, useState } from "react";
import type { Slot } from "../ui/format";
import { slotCanReserve, slotKey } from "../ui/format";
import { RoomPanel, ShopBreadcrumb, ShopInfo, SummaryBar, TimesPanel } from "./ShopPanels";

type Props = {
  headingRef: (node: HTMLHeadingElement | null) => void;
  slots: Slot[];
  loading: boolean;
  relayError: boolean;
  wakingAttempt?: number | null;
  headStale?: boolean;
  slotTaken?: boolean;
  slotTakenRoom?: string | null;
  onBegin: (slot: Slot) => void;
  onRefresh?: () => void | Promise<void>;
};

export function ShopMain({ headingRef, slots, loading, relayError, wakingAttempt = null,
  headStale = false, slotTaken = false, slotTakenRoom = null, onBegin, onRefresh }: Props) {
  const [roomChoice, setRoomChoice] = useState<string | null>(slotTakenRoom);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [takenNotice, setTakenNotice] = useState(false);
  const available = slots.filter((slot) => slotCanReserve(slot));
  const room = roomChoice ?? available[0]?.room ?? null;
  const selected = slots.find((slot) => slotKey(slot) === selectedKey);
  const ready = !!selected && slotCanReserve(selected) && !loading && !relayError && !headStale;
  const current = slots.filter((slot) => slot.room === room).sort((a, b) => a.start - b.start);

  useEffect(() => {
    if (!loading && !relayError && selectedKey && !slots.some((slot) => slotKey(slot) === selectedKey)) {
      setSelectedKey(null);
      setTakenNotice(true);
    }
  }, [loading, relayError, selectedKey, slots]);

  useEffect(() => {
    if (!slotTaken) return;
    setSelectedKey(null);
    setTakenNotice(true);
  }, [slotTaken]);

  return <section className="shop-column shop-page">
    <ShopBreadcrumb />
    {takenNotice && <div className="shop-taken" role="alert">This slot was just taken</div>}
    <div className="shop-card">
      <ShopInfo headingRef={headingRef} loading={loading} />
      <RoomPanel available={available} room={room} loading={loading}
        known={!loading && !relayError}
        onChoose={(name) => {
          setRoomChoice(name);
          setSelectedKey(null);
          setTakenNotice(false);
        }} />
      <TimesPanel current={current} available={available} loading={loading} relayError={relayError}
        wakingAttempt={wakingAttempt} headStale={headStale}
        selectedKey={selectedKey} onSelect={(key) => { setSelectedKey(key); setTakenNotice(false); }}
        onRefresh={onRefresh} />
    </div>
    <SummaryBar selected={selected} ready={ready} selectedKey={selectedKey}
      loading={loading} headStale={headStale} onBegin={onBegin} />
    <div className="shop-links"><a href="#/shop">Shop statistics</a>
      <a href="#/judge">How do I know this is real? Judge view</a></div>
  </section>;
}
