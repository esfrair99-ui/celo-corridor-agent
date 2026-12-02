import { concatHex, type Hex } from "viem";
import { codeFromRepo, fromDataSuffix, toDataSuffix } from "@celo/attribution-tags";

export const DEFAULT_ATTRIBUTION_REPO = "corridorpay/celo-corridor-agent";

export function deriveAppAttributionCode(repoSlug: string = DEFAULT_ATTRIBUTION_REPO): string {
  return codeFromRepo(repoSlug);
}

export function buildAttributionSuffix(codes: string | readonly string[]): Hex {
  const list = typeof codes === "string" ? [codes] : [...codes];
  if (list.length === 0) {
    throw new Error("At least one attribution code is required");
  }
  return toDataSuffix(list);
}

/**
 * Appends an ERC-8021 Celo attribution suffix to encoded transaction calldata.
 * Used when broadcasting Textile FX `transactions.swap.data` or direct calls so
 * on-chain indexers credit the transaction cleanly without affecting ABI decoding.
 */
export function appendAttributionToCalldata(calldata: Hex, codes: string | readonly string[]): Hex {
  const existing = fromDataSuffix(calldata);
  if (existing !== null) {
    return calldata;
  }
  const suffix = buildAttributionSuffix(codes);
  return concatHex([calldata, suffix]);
}

export function inspectCalldataAttribution(calldata: Hex): { codes: string[]; schemaId: number } | null {
  return fromDataSuffix(calldata);
}
