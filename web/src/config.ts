import { isAddress, type Address, type Hex } from "viem";
import { DEMO_OFFER_POLICY } from "@sdk/offer-policy";

const env = import.meta.env;

// Optional pinned block where the Book was deployed; skips the bytecode binary search when scanning logs.
function parseBlock(value: string | undefined): bigint | undefined {
  return value && /^\d+$/.test(value) ? BigInt(value) : undefined;
}
export const config = {
  chainId: 688689,
  rpcUrl: "https://atlantic.dplabs-internal.com",
  explorerUrl: "https://atlantic.pharosscan.xyz",
  book: "0x19f36BcE7eD1837922262F54fcb704EE8aCb826c" as Address,
  token: "0xD40c93ebDAad21De7284CDCc7A49fb3Ff4482c1f" as Address,
  // keccak256 of the deployed runtime code (read once from Atlantic at deployment). Evidence is checked
  // against these fixed values, so a replaced contract fails instead of being trusted as "current".
  bookCodeHash: "0x5874fd8ce0eb318244da2b9097dfaa65d1e4d821e0ec83f5a9026f3052d79083" as Hex,
  tokenCodeHash: "0x9776b6b50a9f524d97ea6cc7da0a14d00ea0d68669717794cebf10b851a6eb07" as Hex,
  targetedSponsor: "0x78e4F60a08118F57b63f063bAC296cC38a4adA66" as Address,
  voucherSponsor: (env.VITE_VOUCHER_SPONSOR && isAddress(env.VITE_VOUCHER_SPONSOR)
    ? env.VITE_VOUCHER_SPONSOR : undefined) as Address | undefined,
  sponsorRegistry: "0x6971878d08a820dcd2ac83a879752788ade4f6c5" as Address,
  sponsorMinHeadroomWei: env.VITE_SPONSOR_MIN_HEADROOM_WEI && /^\d+$/.test(env.VITE_SPONSOR_MIN_HEADROOM_WEI)
    ? BigInt(env.VITE_SPONSOR_MIN_HEADROOM_WEI) : 20_000_000_000_000_000n,
  faucetSponsor: "0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356" as Address,
  challengeSponsor: "0xfa219F1493D5ee63cEbC266327E40F0A299D431B" as Address,
  privyAppId: "cmxid8csm01200glbu7tanec9",
  deployBlock: parseBlock(env.VITE_DEPLOY_BLOCK),
  relayUrl: env.VITE_RELAY_URL || "http://localhost:8080",
  shopAddress: (env.VITE_SHOP_ADDRESS && isAddress(env.VITE_SHOP_ADDRESS)
    ? env.VITE_SHOP_ADDRESS
    : env.DEV && env.VITE_MOCK === "1"
      ? "0x7e5f4552091a69125d5dfcb7b8c2659029395bdf"
      : "0x000000000000000000000000000000000000dEaD") as Address,
  statsShopAddress: (env.VITE_SHOP_ADDRESS && isAddress(env.VITE_SHOP_ADDRESS)
    ? env.VITE_SHOP_ADDRESS
    : "0x39C0e1BAF36E4d36c3f4c48C066622754c350a66") as Address,
  resources: DEMO_OFFER_POLICY.resources,
  deposit: DEMO_OFFER_POLICY.deposit,
  feeBps: DEMO_OFFER_POLICY.feeBps,
  customerSponsor: "0x78e4F60a08118F57b63f063bAC296cC38a4adA66" as Address,
  mock: env.DEV && env.VITE_MOCK === "1",
} as const;

// Compile-time flag: Vite replaces import.meta.env.DEV with false in production, so every
// branch guarded by IS_MOCK (and its strings) is removed from the production bundle.
export const IS_MOCK = import.meta.env.DEV && import.meta.env.VITE_MOCK === "1";
