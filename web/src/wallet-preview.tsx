import { useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { WalletDialog } from "./components/WalletDialog";
import type { WalletChoiceValue } from "./components/WalletChoice";
import type { DiscoveredWallet } from "./lib/wallet/eip6963";
import { FairSlotMark } from "./components/FairSlotMark";
import "./style.css";

const state = new URLSearchParams(location.search).get("state") ?? "unselected";
const emailAvailable = state === "email";
const emailState = state === "email-loading" ? "loading"
  : state === "email-origin" ? "origin"
    : state === "email-chunk-error" ? "load-error" : "idle";
const wallets: DiscoveredWallet[] = state === "no-browser" ? [] : [{
  info: { uuid: "preview", name: "MetaMask", icon: "", rdns: "io.metamask" },
  provider: { request: async () => null },
}];

function Preview() {
  const [open, setOpen] = useState(true);
  const reserve = useRef<HTMLButtonElement>(null);
  const accepted = useRef(false);
  const connect = async (_choice: WalletChoiceValue) => {
    if (state === "connecting") return new Promise<void>(() => {});
    if (state === "rejected") throw Object.assign(new Error("declined"), { name: "UserRejected", code: 4001 });
    accepted.current = true;
    setOpen(false);
  };
  return <div className="app-shell"><header className="topbar">
    <a className="brand" href="#/"><FairSlotMark className="brand-mark" />FairSlot</a>
    <span className="network"><span className="network-dot" /> Pharos Atlantic testnet</span>
  </header><main className="layout"><section className="shop-column shop-page">
    <h1>Lumen Spa</h1><p className="lead">Treatment room 1 · Today, 2:00 PM</p>
    <button ref={reserve} className="button button-primary" onClick={() => setOpen(true)}>Reserve</button>
  </section></main>
    <WalletDialog open={open} onOpenChange={setOpen} opener={reserve} accepted={accepted}
      room="Treatment room 1" wallets={wallets} connect={connect}
      emailAvailable={emailAvailable} emailState={emailState} />
  </div>;
}

createRoot(document.getElementById("root")!).render(<Preview />);
