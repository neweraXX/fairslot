# FairSlot web

Static Vite + React 19 interface for the Pharos Atlantic FairSlot demo.

## Run

All commands run in Docker, so nothing is installed on the host. Run them from the repository root; `npm ci` needs the network once.

```sh
docker run --rm -v "$PWD":/work -w /work/web node:22-bookworm npm ci
docker run --rm -p 127.0.0.1:5173:5173 -v "$PWD":/work -w /work/web node:22-bookworm \
  npm run dev -- --host 0.0.0.0
docker run --rm --network none -v "$PWD":/work -w /work/web node:22-bookworm npm test
docker run --rm --network none -v "$PWD":/work -w /work/web node:22-bookworm npm run build
```

`npm test` runs the unit and component tests, builds the production bundle and checks that no development-only text (mock chain, state fixtures) is shipped. Set `VITE_RELAY_URL` and `VITE_SHOP_ADDRESS` in `.env.local` to point the app at a relay and a demo shop. `VITE_MOCK=1` (dev server only) runs the whole booking and cancel flow against an in-memory chain and relay so the real SDK code can be exercised without a network; results are labelled as mock. `#/__states/<fixture>` lists every UI state and exists only in dev builds.

Responsive screenshots (1440×900, 390×844) come from a headless browser running the mock dev server:

```sh
docker run --rm -v "$PWD":/work -w /work/web mcr.microsoft.com/playwright:v1.58.0-noble \
  npm run capture
```

## Layout

- `src/lib/flows`: booking and cancel flows (offer check, sign, preflight, send, evidence check, resume after reload).
- `src/lib`: RPC, relay client, session key, wallet adapters.
- `src/mock`: in-memory chain and relay used only by tests and `VITE_MOCK=1`.
- `src/screens`, `src/components`, `src/hooks`, `src/ui`: screens, shared components and hooks.
- `scripts/`: screenshot capture and the production bundle check.

## Known limits

This build covers the shop, wallet choice (demo wallet, browser wallet, email through Privy), booking, result, cancel, rating, shop statistics and the judge view. It runs against the real Atlantic chain through the relay, and against an in-memory chain with `VITE_MOCK=1` for tests. Email login is lazy-loaded and only appears when Privy accepts the site's origin; the on-chain rating transaction has been exercised from the browser (`evidence/e2e-rate-2026-12-17.md`); email sign-in has been tried by hand but has no recorded evidence.
