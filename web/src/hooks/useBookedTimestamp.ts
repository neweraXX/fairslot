import { useEffect, useState } from "react";
import { parseAbiItem, type AbiEvent, type Hex } from "viem";
import { publicClient } from "../lib/chain";
import { config } from "../config";

const bookedEvent = parseAbiItem(
  "event Booked(bytes32 indexed bookingId, address indexed owner, address indexed shop, " +
  "bytes32 resourceId, uint64 start, uint64 end, uint256 deposit, uint16 feeBps, address executor)",
) as AbiEvent;

/** Search recent blocks for this exact booking ID; an old or unavailable event stays unknown. */
export function useBookedTimestamp(bookingId?: Hex, refundBlock?: string | null): bigint | null {
  const [timestamp, setTimestamp] = useState<bigint | null>(null);
  useEffect(() => {
    if (!bookingId || !refundBlock) return;
    let active = true;
    const lookup = async () => {
      let high = BigInt(refundBlock);
      const floor = high > 20_000n ? high - 20_000n : 0n;
      const minimum = config.deployBlock && config.deployBlock > floor ? config.deployBlock : floor;
      while (high >= minimum && active) {
        const low = high > 999n ? high - 999n : 0n;
        const fromBlock = low > minimum ? low : minimum;
        const logs = await publicClient.getLogs({
          address: config.book, event: bookedEvent, args: { bookingId }, fromBlock, toBlock: high,
        });
        if (logs.length) {
          const block = await publicClient.getBlock({ blockNumber: logs[0]!.blockNumber });
          if (active) setTimestamp(block.timestamp);
          return;
        }
        if (fromBlock === 0n) return;
        high = fromBlock - 1n;
      }
    };
    void lookup().catch(() => { if (active) setTimestamp(null); });
    return () => { active = false; };
  }, [bookingId, refundBlock]);
  return timestamp;
}
