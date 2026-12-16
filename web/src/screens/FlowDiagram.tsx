export function FlowDiagram() {
  return <figure className="flow-diagram">
    <h2>How the transaction moves</h2>
    <p className="diagram-hint">Scroll the diagram sideways to see every step.</p>
    <div className="diagram-scroll"><svg viewBox="0 0 760 230" role="img"
      aria-labelledby="flow-title" aria-describedby="flow-desc">
      <title id="flow-title">Sponsored booking flow</title>
      <desc id="flow-desc">Owner O signs the booking intent in the browser. Session key K sends a type 0x53
        transaction to Book. The relay only activates K with one wei. The designated sponsor pays the
        approved network fee.</desc>
      <g fill="white" stroke="currentColor" strokeWidth="2">
        <rect x="12" y="30" width="150" height="70" rx="12" />
        <rect x="305" y="30" width="150" height="70" rx="12" />
        <rect x="598" y="30" width="150" height="70" rx="12" />
        <rect x="150" y="150" width="150" height="64" rx="12" />
        <rect x="460" y="150" width="150" height="64" rx="12" />
        <path d="M162 65h143M455 65h143" fill="none" />
        <path d="M225 150v-25h155v-25M535 150v-25h-105v-25" fill="none" strokeDasharray="6 5" />
      </g>
      <g fill="currentColor" textAnchor="middle" fontSize="15">
        <text x="87" y="60">Owner O</text><text x="87" y="81" fontSize="12">signs in the browser</text>
        <text x="380" y="60">Session key K</text><text x="380" y="81" fontSize="12">sends the 0x53 tx</text>
        <text x="673" y="60">Book</text><text x="673" y="81" fontSize="12">holds the deposit</text>
        <text x="225" y="178">Relay</text><text x="225" y="199" fontSize="12">activates K with 1 wei</text>
        <text x="535" y="178">Sponsor</text><text x="535" y="199" fontSize="12">pays the approved fee</text>
        <text x="233" y="55" fontSize="11">signed intent</text>
        <text x="527" y="55" fontSize="11">0x53 transaction</text>
      </g>
    </svg></div>
    <figcaption>O signs off chain in the browser. K sends the transaction to Book. The relay only gives K
      one wei so the account exists. The designated sponsor pays the network fee when approved; Book holds
      or refunds the sUSD deposit.</figcaption>
  </figure>;
}
