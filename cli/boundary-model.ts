export interface BoundaryRecord {
  boundary: string;
  classification?: string;
  decision?: "BLOCK";
  reasons: string[];
  transactionSent: boolean;
  customerLossWei?: string;
}

export function buildBoundaryDryRun(): BoundaryRecord[] {
  return [
    {
      boundary: "on-chain-approved-app-revert",
      classification: "APPROVED_APP_REVERT",
      reasons: [
        "Mock sponsor accepted the payment context.",
        "The app rejects the intent because its executor is K1 while sender is K2.",
      ],
      transactionSent: false,
      customerLossWei: "0",
    },
    {
      boundary: "preflight-unactivated-and-over-quota",
      decision: "BLOCK",
      reasons: ["SenderAccountNotActivated", "GasLimitAboveSponsorCap"],
      transactionSent: false,
    },
  ];
}
