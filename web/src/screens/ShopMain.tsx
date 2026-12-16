import { useEffect, useState } from "react";
import type { Slot } from "../ui/format";
import { slotCanReserve, slotKey } from "../ui/format";
import { RoomPanel, ShopBreadcrumb, ShopInfo, SummaryBar, TimesPanel } from "./ShopPanels";

type Props = {
  headingRef: (node: HTMLHeadingElement | null) => void;
  slots: Slot[];
  loading: boolean;
  relayError: boolean;
  onBegin: (slot: Slot) => void;
  onRefresh?: () => void | Promise<void>;
};

export function ShopMain({ headingRef, slots, loading, relayError, onBegin, onRefresh }: Props) {
  const [roomChoice, setRoomChoice] = useState<string | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const available = slots.filter((slot) => slotCanReserve(slot));
  const room = roomChoice && available.some((slot) => slot.room === roomChoice)
    ? roomChoice : available[0]?.room ?? null;
  const selected = slots.find((slot) => slotKey(slot) === selectedKey);
  const ready = !!selected && slotCanReserve(selected) && !loading && !relayError;
  const current = slots.filter((slot) => slot.room === room).sort((a, b) => a.start - b.start);

  useEffect(() => {
    if (!loading && selectedKey && !slots.some((slot) => slotKey(slot) === selectedKey)) {
      setSelectedKey(null);
    }
  }, [loading, selectedKey, slots]);

  return <section className="shop-column shop-page">
    <ShopBreadcrumb />
    <div className="shop-card">
      <ShopInfo headingRef={headingRef} loading={loading} />
      <RoomPanel available={available} room={room} loading={loading} relayError={relayError}
        onChoose={(name) => {
          setRoomChoice(name);
          setSelectedKey(null);
        }} />
      <TimesPanel current={current} available={available} loading={loading} relayError={relayError}
        selectedKey={selectedKey} onSelect={setSelectedKey} onRefresh={onRefresh} />
    </div>
    <SummaryBar selected={selected} ready={ready} selectedKey={selectedKey}
      loading={loading} onBegin={onBegin} />
    <div className="shop-links"><a href="#/shop">Shop statistics</a>
      <a href="#/judge">How do I know this is real? Judge view</a></div>
  </section>;
}
