export function FairSlotMark({ className = "" }: { className?: string }) {
  return <svg className={className} viewBox="0 0 32 32" fill="none" aria-hidden="true">
    <rect x="2" y="2" width="28" height="28" rx="9" fill="currentColor" />
    <path d="M10 21V11h12M10 16h9" stroke="white" strokeWidth="2.6"
      strokeLinecap="round" strokeLinejoin="round" />
    <circle cx="22" cy="21" r="2" fill="white" />
  </svg>;
}
