export function FairSlotMark({ className = "" }: { className?: string }) {
  return <svg className={className} viewBox="0 0 32 32" fill="none" aria-hidden="true">
    <rect x="1" y="1" width="30" height="30" rx="10" stroke="currentColor" strokeWidth="1.5" />
    <path d="M10 22V10h12M10 16h10" stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round" />
    <circle cx="22" cy="22" r="2" fill="currentColor" />
  </svg>;
}
