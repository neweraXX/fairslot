export type Classification =
  | "RPC_REJECTED"
  | "TIMEOUT"
  | "SPONSOR_DECLINED"
  | "APPROVED_APP_REVERT"
  | "SUCCESS"
  | "UNKNOWN";

export interface ClassifyInput {
  rpcErrorCode?: number;
  timedOut?: boolean;
  receiptStatus?: number;
  senderBalanceBefore?: bigint;
  senderBalanceAfter?: bigint;
  gasUsed?: bigint;
  effectiveGasPrice?: bigint;
  payer?: string | null;
}

export interface ClassificationResult {
  classification: Classification;
  reason: string;
  rpcErrorCode?: number;
}

function unknown(reason: string): ClassificationResult {
  return { classification: "UNKNOWN", reason };
}

export function classifyTx(input: ClassifyInput): ClassificationResult {
  if (input.rpcErrorCode !== undefined) {
    return {
      classification: "RPC_REJECTED",
      reason: "RPC rejected the transaction before inclusion.",
      rpcErrorCode: input.rpcErrorCode,
    };
  }

  if (input.timedOut) {
    return {
      classification: "TIMEOUT",
      reason:
        "No inclusion result; inspect transaction hash and sender nonce before retrying.",
    };
  }

  if (input.receiptStatus === 1) {
    return {
      classification: "SUCCESS",
      reason: "The transaction was included and succeeded.",
    };
  }

  if (input.receiptStatus !== 0) {
    return unknown("Receipt status is missing or unsupported.");
  }

  const required = [
    input.senderBalanceBefore,
    input.senderBalanceAfter,
    input.gasUsed,
    input.effectiveGasPrice,
  ];
  if (required.some((value) => value === undefined)) {
    return unknown(
      "Historical sender balance or receipt fee evidence is missing.",
    );
  }

  const senderPaid = input.senderBalanceBefore! - input.senderBalanceAfter!;
  const expectedFee = input.gasUsed! * input.effectiveGasPrice!;

  if (senderPaid === expectedFee) {
    return {
      classification: "SPONSOR_DECLINED",
      reason:
        "This sender paid exactly gasUsed × effectiveGasPrice for the failed transaction.",
    };
  }

  if (senderPaid === 0n && input.payer) {
    return {
      classification: "APPROVED_APP_REVERT",
      reason:
        "The included failed transaction names a payer and the sender balance did not decrease.",
    };
  }

  return unknown(
    `Sender fee attribution is ambiguous: balance fell by ${senderPaid} wei; expected ${expectedFee} wei.`,
  );
}
