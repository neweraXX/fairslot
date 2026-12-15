# W2a accessibility review (§8.6)

| Check | Result | Evidence / limitation |
|---|---|---|
| Controls have readable names | Pass | Back, re-read, refresh, receipt and source links have visible labels. |
| Keyboard operation | Pass | Native buttons and links; no pointer-only control in W2a. |
| Visible focus | Pass | Shared `focus-visible` outline in `styles/base.css`. |
| Tap targets | Pass | Visible Judge and Shop buttons/links measure at least 44px high in Playwright. |
| Status beyond colour | Pass | VALID/INVALID/UNKNOWN and sync state are text. |
| Live status | Pass | Chain read and log scan use `role=status` with polite updates. |
| Full hashes and addresses | Pass | Judge receipt and addresses show complete values and wrap. |
| Error recovery | Pass | Shop offers Refresh; Judge keeps recorded evidence if re-read is UNKNOWN. |
| Reduced motion | Pass | W2a adds no animation. |
| Mobile width | Pass | Playwright 390×844 shots: no horizontal overflow. |
| 320px and 200% zoom | Pass | Playwright audit: no horizontal overflow on Judge or Shop. |
| Contrast | Pass | Canvas ratios: text 14.49, muted 8.11, link 8.33, action 5.98. |
| No JavaScript | Existing | `index.html` has noscript text; static attempts JSON remains reachable. |

The Judge's static fixture is a historical record. VALID appears only after the chain re-read
matches transaction, receipt, canonical block, contract code, logs, and owner balances.
