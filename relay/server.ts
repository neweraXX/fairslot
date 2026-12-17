import { privateKeyToAccount } from "viem/accounts";
import { createServer } from "node:http";
import { keccak256, type Address, type Hex } from "viem";
import { JsonRpcClient } from "../sdk/rpc.js";
import { quoteFees } from "../sdk/fees.js";
import { RelayEngine, type LedgerRow, type RelayAdapter } from "./engine.js";
import { createRelayHttpServer } from "./http.js";
import { DEMO_OFFER_POLICY } from "../sdk/offer-policy.js";
import { OfferService } from "./offers.js";
import { parsePrivateKey, parseVoucherEnvironment } from "./env.js";
import { HttpVoucherRpc } from "./voucher-rpc.js";
import { VoucherService } from "./voucher.js";

function requiredEnvironment(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing ${name}`);
  }
  return value;
}

function commaSeparatedSet(
  value: string | undefined,
  fallback: string,
): Set<string> {
  return new Set(
    (value ?? fallback)
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean),
  );
}

const rpcUrl = requiredEnvironment("RPC_URL");
const relayPrivateKey = parsePrivateKey("RELAY_PRIVATE_KEY", process.env.RELAY_PRIVATE_KEY);
const chainId = Number(process.env.CHAIN_ID ?? "688689");
const port = Number(process.env.PORT ?? "8080");
const relayGasPriceCap = BigInt(process.env.RELAY_GAS_PRICE_CAP_WEI ?? "10000000000");
const relayAccount = privateKeyToAccount(relayPrivateKey);
const rpc = new JsonRpcClient(rpcUrl);

const adapter: RelayAdapter = {
  async prepareOneWei(k: Address) {
    const [nonceHex, fees] = await Promise.all([
      rpc.call<Hex>("eth_getTransactionCount", [
        relayAccount.address,
        "pending",
      ]),
      quoteFees(rpc, relayGasPriceCap),
    ]);
    const nonce = BigInt(nonceHex);
    if (nonce > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new Error("RelayNonceOutsideSupportedRange");
    }
    const maxFeePerGas = fees.maxFeePerGas;
    const rawTx = await relayAccount.signTransaction({
      type: "eip1559",
      chainId,
      nonce: Number(nonce),
      to: k,
      value: 1n,
      gas: 21_000n,
      maxFeePerGas,
      maxPriorityFeePerGas: 0n,
    });

    return {
      rawTx,
      hash: keccak256(rawTx),
      nonce,
      maxFeeWei: 21_000n * maxFeePerGas,
    };
  },

  async broadcast(row: LedgerRow) {
    const returnedHash = await rpc.call<Hex>(
      "eth_sendRawTransaction",
      [row.rawTx],
      false,
    );
    if (returnedHash.toLowerCase() !== row.hash.toLowerCase()) {
      throw new Error("BroadcastHashMismatch");
    }
  },

  async reconcile(row: LedgerRow) {
    const [receipt, transaction, relayNonce, receiverBalance] =
      await Promise.all([
        rpc.call<{ status: Hex } | null>("eth_getTransactionReceipt", [
          row.hash,
        ]),
        rpc.call<unknown | null>("eth_getTransactionByHash", [row.hash]),
        rpc.call<Hex>("eth_getTransactionCount", [
          relayAccount.address,
          "latest",
        ]),
        rpc.call<Hex>("eth_getBalance", [row.k, "latest"]),
      ]);
    if (receipt && BigInt(receipt.status) === 1n) {
      return "confirmed";
    }
    if (transaction) {
      return "pending";
    }

    // Nonce advancement and K's balance are checked, but do not alone prove this tx paid.
    const nonceAdvanced = BigInt(relayNonce) > BigInt(row.nonce);
    const receiverActivated = BigInt(receiverBalance) > 0n;
    if (nonceAdvanced || receiverActivated) {
      return "unknown";
    }
    return "unknown";
  },

  async balance() {
    return BigInt(
      await rpc.call<Hex>("eth_getBalance", [relayAccount.address, "latest"]),
    );
  },
  async relayNonces() {
    const [latest, pending] = await Promise.all([
      rpc.call<Hex>("eth_getTransactionCount", [relayAccount.address, "latest"]),
      rpc.call<Hex>("eth_getTransactionCount", [relayAccount.address, "pending"]),
    ]);
    return { latest: BigInt(latest), pending: BigInt(pending) };
  },
  async accountState(k: Address) {
    const [balance, nonce] = await Promise.all([
      rpc.call<Hex>("eth_getBalance", [k, "latest"]),
      rpc.call<Hex>("eth_getTransactionCount", [k, "latest"]),
    ]);
    return { balance: BigInt(balance), nonce: BigInt(nonce) };
  },
  async latestBlockNumber() {
    return BigInt(await rpc.call<Hex>("eth_blockNumber"));
  },
  async blockTimestamp(number: bigint) {
    const block = await rpc.call<{ timestamp: Hex } | null>("eth_getBlockByNumber", [`0x${number.toString(16)}`, false]);
    if (!block) throw new Error("DailyBudgetBlockUnavailable");
    return BigInt(block.timestamp);
  },
  async relayNonceAt(number: bigint) {
    return BigInt(await rpc.call<Hex>("eth_getTransactionCount", [relayAccount.address, `0x${number.toString(16)}`]));
  },
};

const engine = new RelayEngine(
  process.env.LEDGER_PATH ?? "relay/data/ledger.jsonl",
  chainId,
  adapter,
  BigInt(process.env.MIN_RELAY_BALANCE_WEI ?? "1000000000000000"),
  BigInt(process.env.DAILY_BUDGET_WEI ?? "10000000000000000"),
  Date.now,
  21_000n * relayGasPriceCap + 1n,
);

const offersEnabled = process.env.RELAY_OFFERS_ENABLED === "true";
const voucherEnvironment = parseVoucherEnvironment(process.env);
const voucherService = voucherEnvironment ? new VoucherService(engine, new HttpVoucherRpc(rpcUrl), {
  ...voucherEnvironment,
  book: requiredEnvironment("OFFERS_BOOK_ADDRESS") as Address,
  chainId,
}) : undefined;
const offerService = offersEnabled ? new OfferService({
  enabled: true,
  privateKey: parsePrivateKey("SHOP_DEMO_PRIVATE_KEY", process.env.SHOP_DEMO_PRIVATE_KEY),
  relayPrivateKey,
  book: requiredEnvironment("OFFERS_BOOK_ADDRESS") as Address,
  chainId,
  feeBps: Number(process.env.OFFERS_FEE_BPS ?? DEMO_OFFER_POLICY.feeBps),
  cacheTtlMs: Number(process.env.OFFERS_CACHE_TTL_MS ?? "60000"),
  rpc,
}) : undefined;

await engine.load();
engine.startReconciliation(Number(process.env.RELAY_RECONCILE_INTERVAL_MS ?? "30000"));
offerService?.start(Number(process.env.OFFERS_REFRESH_INTERVAL_MS ?? "60000"));

const server = createRelayHttpServer(engine, {
  allowedHosts: commaSeparatedSet(process.env.ALLOWED_HOSTS, "localhost"),
  allowedOrigins: commaSeparatedSet(process.env.ALLOWED_ORIGINS, ""),
  bodyLimitBytes: Number(process.env.MAX_BODY_BYTES ?? "4096"),
  minuteLimit: Number(process.env.RATE_LIMIT_MINUTE ?? "10"),
  hourLimit: Number(process.env.RATE_LIMIT_HOUR ?? "50"),
  dayLimit: Number(process.env.RATE_LIMIT_DAY ?? "100"),
  trustProxy: process.env.RELAY_TRUST_PROXY === "true",
  cleanupIntervalMs: Number(process.env.RELAY_CLEANUP_INTERVAL_MS ?? "60000"),
  disableCleanupTimer: false,
  retryAfterSeconds: Number(process.env.RELAY_RETRY_AFTER_SECONDS ?? "10"),
  ...(offerService ? { offers: offerService } : {}),
  ...(voucherService ? { voucher: voucherService } : {}),
});

server.listen(port, "0.0.0.0", () => {
  console.log(
    `FairSlot relay listening on port ${port}; relay=${relayAccount.address}`,
  );
});

function stop(serverToStop: ReturnType<typeof createServer>): void {
  engine.stopReconciliation();
  offerService?.stop();
  serverToStop.close(() => process.exit(0));
}

process.on("SIGINT", () => stop(server));
process.on("SIGTERM", () => stop(server));
