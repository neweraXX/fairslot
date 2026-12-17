export function SpaArt({ className = "" }: { className?: string }) {
  return <svg className={className} viewBox="0 0 320 160" fill="none" aria-hidden="true">
    <path d="M8 143c45-40 75-48 115-27 44 24 89 13 189-75" />
    <path d="M36 154c42-35 73-39 114-18 48 24 96 4 161-52" />
    <path d="M182 107c-1-36 18-70 56-95-1 40-20 70-56 95Z" />
    <path d="M188 104c30-28 61-34 95-22-24 25-55 34-95 22Z" />
    <path d="M183 112c-14-33-40-48-77-46 13 29 38 45 77 46Z" />
    <path d="M182 112c-1 14-5 26-12 39" />
  </svg>;
}
