import { FakeChainDispatch } from "./chain/dispatch";

export { type FakeChainFaults } from "./chain/state";
export { FakeChainDispatch } from "./chain/dispatch";

export class FakeChain extends FakeChainDispatch {}

export const fakeChain = new FakeChain();
