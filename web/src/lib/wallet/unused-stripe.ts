// Privy's optional funding UI imports Stripe even when this app only uses email login.
export async function loadStripe(): Promise<never> {
  throw new Error("Stripe funding is not available in FairSlot");
}
