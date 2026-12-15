export function FlowDiagram() {
  return (
    <figure className="flow-diagram">
      <p className="diagram-hint">Scroll sideways to see the complete diagram.</p>
      <svg viewBox="0 0 660 210" role="img" aria-labelledby="flow-title flow-desc">
        <title id="flow-title">How a sponsored booking reaches the chain</title>
        <desc id="flow-desc">
          Owner O signs off chain. Relay receives the request. Session key K sends a type 0x53
          transaction to Book. Sponsor pays gas. Book holds and refunds the deposit.
        </desc>
        <g fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M100 55H215M325 55H435M545 55H610M490 75V145H355" />
          <path d="m208 49 8 6-8 6m220-12 8 6-8 6m168-12 8 6-8 6" />
        </g>
        <g fill="currentColor" fontSize="16" textAnchor="middle">
          <text x="55" y="50">Owner O</text><text x="270" y="50">Relay</text>
          <text x="490" y="50">Key K</text><text x="625" y="50">Book</text>
          <text x="145" y="38" fontSize="11">signs</text>
          <text x="380" y="38" fontSize="11">request</text>
          <text x="574" y="38" fontSize="11">0x53</text>
          <text x="420" y="135" fontSize="12">gas fee</text>
          <text x="330" y="175">Sponsor</text>
          <text x="560" y="195" fontSize="12">5 sUSD held / refunded</text>
        </g>
        <path d="M625 75V175H515" fill="none" stroke="currentColor" strokeWidth="2" />
      </svg>
      <figcaption>
        O signs an intent off chain. The relay prepares K, which sends type 0x53 to Book.
        The designated sponsor covers network fees when approved; Book holds or refunds sUSD.
      </figcaption>
    </figure>
  );
}
