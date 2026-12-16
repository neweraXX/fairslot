import { useRef, useState } from "react";
import { Mail, WalletCards, Zap } from "lucide-react";
import { Button, RadioGroup, RadioItem } from "./ui";
import type { DiscoveredWallet } from "../lib/wallet/eip6963";

export type WalletChoiceValue =
  | { kind: "email" }
  | { kind: "browser"; wallet: DiscoveredWallet }
  | { kind: "demo" };

type Choice = { id: string; title: string; detail: string; note?: string; value: WalletChoiceValue };

function availableChoices(wallets: DiscoveredWallet[], emailAvailable: boolean): Choice[] {
  const email: Choice[] = emailAvailable ? [{
    id: "email", title: "Continue with email", detail: "Email is handled by Privy", value: { kind: "email" },
  }] : [];
  const browser: Choice[] = wallets.map((wallet) => ({
    id: `browser-${wallet.info.uuid}`, title: wallet.info.name,
    detail: "Use my browser wallet", value: { kind: "browser", wallet },
  }));
  return [...email, ...browser, {
    id: "demo", title: "Try instantly", detail: "Demo wallet on this page",
    note: "Test wallet created in this tab. Testnet only; nothing real.", value: { kind: "demo" },
  }];
}

export function walletErrorMessage(error: unknown): string {
  const named = error as { name?: string; code?: number } | null;
  if (named?.name === "UserRejected" || Number(named?.code) === 4001) {
    return "You declined the connection. Try again or pick another option.";
  }
  if (named?.name === "Unauthorized" || Number(named?.code) === 4100) {
    return "Allow this site in your wallet, then press Continue.";
  }
  return "Could not connect. Try again.";
}

function ChoiceCard({ choice }: { choice: Choice }) {
  const icon = choice.value.kind === "browser" ? choice.value.wallet.info.icon : "";
  return <RadioItem value={choice.id} className="wallet-option">
    <span className="wallet-option-icon" aria-hidden="true">
      {choice.value.kind === "email" ? <Mail size={21} />
        : choice.value.kind === "demo" ? <Zap size={21} />
          : icon && /^(data:image\/|https:\/\/)/.test(icon)
            ? <img src={icon} alt="" /> : <WalletCards size={21} />}
    </span>
    <span className="wallet-option-copy"><strong>{choice.title}</strong>
      <small>{choice.detail}</small>{choice.note && <small>{choice.note}</small>}</span>
    <span className="wallet-option-mark" aria-hidden="true" />
  </RadioItem>;
}

export function WalletChoice({ wallets, emailAvailable = false, onConnect, onBack,
  onBusyChange, continueVariant = "primary", showBack = true }: {
  wallets: DiscoveredWallet[];
  emailAvailable?: boolean;
  onConnect: (choice: WalletChoiceValue) => Promise<void>;
  onBack: () => void;
  onBusyChange?: (busy: boolean) => void;
  continueVariant?: "primary" | "secondary";
  showBack?: boolean;
}) {
  const choices = availableChoices(wallets, emailAvailable);
  const [selected, setSelected] = useState("");
  const [phase, setPhase] = useState<"idle" | "connecting" | "error">("idle");
  const [error, setError] = useState("");
  const connecting = useRef(false);
  const value = choices.some((choice) => choice.id === selected)
    ? selected : choices.length === 1 ? choices[0]!.id : "";
  const active = choices.find((choice) => choice.id === value);

  const continueToWallet = async () => {
    if (!active || connecting.current) return;
    connecting.current = true;
    onBusyChange?.(true);
    setPhase("connecting");
    setError("");
    try {
      await onConnect(active.value);
      setPhase("idle");
    } catch (cause) {
      setError(walletErrorMessage(cause));
      setPhase("error");
    } finally {
      connecting.current = false;
      onBusyChange?.(false);
    }
  };

  return <div className="wallet-choice">
    <RadioGroup aria-label="Confirmation method" className="wallet-options" value={value}
      disabled={phase === "connecting"} onValueChange={(next) => {
        setSelected(next);
        setError("");
        setPhase("idle");
      }}>
      {choices.map((choice) => <ChoiceCard key={choice.id} choice={choice} />)}
    </RadioGroup>
    {phase === "connecting" && <p className="wallet-status" role="status">
      Connecting to {active?.title}…
    </p>}
    {error && <p className="wallet-error" role="alert">{error}</p>}
    <div className="wallet-actions">
      {showBack && <Button variant="secondary" disabled={phase === "connecting"} onClick={onBack}>Back</Button>}
      <div className="wallet-continue">
        <Button variant={continueVariant} disabled={!active || phase === "connecting"}
          onClick={() => void continueToWallet()}>
          {phase === "connecting" ? "Connecting…" : "Continue"}
        </Button>
        {!active && <small>Choose an option</small>}
      </div>
    </div>
  </div>;
}
