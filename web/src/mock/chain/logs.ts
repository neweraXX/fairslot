import {
  encodeAbiParameters,
  encodeEventTopics,
  type Abi,
  type Address,
  type Hex,
} from "viem";
import bookAbiJson from "@sdk/abi/FairSlotBook.json" with { type: "json" };
import tokenAbiJson from "@sdk/abi/FairSlotToken.json" with { type: "json" };
import { config } from "../../config";

const bookAbi = bookAbiJson as Abi;
const tokenAbi = tokenAbiJson as Abi;

export function buildEventLog(
  abi: Abi,
  name: string,
  values: Record<string, unknown>,
) {
  const event = abi.find((item) => item.type === "event" && item.name === name);
  if (!event || event.type !== "event") throw new Error(`UnknownEvent:${name}`);
  const args = Object.fromEntries(
    event.inputs.map((input) => [input.name, values[input.name!]]),
  );
  const topics = encodeEventTopics({
    abi,
    eventName: name as never,
    args: args as never,
  });
  const nonIndexed = event.inputs.filter((input) => !input.indexed);
  const data = encodeAbiParameters(
    nonIndexed as never,
    nonIndexed.map((input) => args[input.name!]) as never,
  );
  const address = abi === tokenAbi ? config.token : config.book;
  return {
    address: address as Address,
    topics: topics as Hex[],
    data,
    logIndex: "0x0" as Hex,
  };
}

export function tokenEventAbi(): Abi {
  return tokenAbi;
}

export function bookEventAbi(): Abi {
  return bookAbi;
}
