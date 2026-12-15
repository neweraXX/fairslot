import type { ReactNode } from "react";
import { Button } from "../components/ui";

export function Layout({
  children,
  demoWallet,
  exportedKey,
  onExport,
}: {
  children: ReactNode;
  demoWallet: boolean;
  exportedKey: string | null;
  onExport: () => void;
}) {
  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="#/" aria-label="FairSlot home">
          <span className="brand-mark">F</span>
          <span>FairSlot</span>
        </a>
        <div className="network">
          <span className="network-dot" />
          Pharos Atlantic testnet
        </div>
      </header>
      {children}
      <footer>
        <span>FairSlot</span>
        <span>Pharos Atlantic testnet</span>
        {demoWallet && (
          <div className="demo-export">
            <strong>Demo wallet</strong>
            <Button variant="secondary" onClick={onExport}>
              Export demo wallet key
            </Button>
            {exportedKey && (
              <p className="mono">Demo private key · {exportedKey}</p>
            )}
          </div>
        )}
      </footer>
    </div>
  );
}
