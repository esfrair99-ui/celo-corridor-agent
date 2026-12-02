import crypto from "node:crypto";
import { toHex, type Address, type Hex, type WalletClient } from "viem";
import { appendAttributionToCalldata } from "./attribution.ts";
import { TEXTILE_CELO_CONTRACTS, isFeeCurrencyAdapter } from "./tokens.ts";

export const TEXTILE_API_BASE = "https://api.textilecredit.com";

export interface TextileTicker {
  readonly ticker_id: string;
  readonly base_currency: string;
  readonly target_currency: string;
  readonly last_price: string;
  readonly bid: string;
  readonly ask: string;
  readonly high: string;
  readonly low: string;
  readonly base_volume: string;
  readonly target_volume: string;
}

export interface TextileDepthPoint {
  readonly sellAmount: string;
  readonly buyAmount: string;
}

export interface TextilePairDepth {
  readonly sellToken: Address;
  readonly buyToken: Address;
  readonly sellDecimals: number;
  readonly buyDecimals: number;
  readonly minSellAmount: string;
  readonly maxSellAmount: string;
  readonly levels: TextileDepthPoint[];
}

export interface TextileRfqTransaction {
  readonly to: Address;
  readonly data: Hex;
  readonly value: string;
  readonly chainId: number;
}

export interface TextileFirmQuoteResponse {
  readonly data: {
    readonly rfqId: string;
    readonly claimToken: string;
    readonly status: "quoted" | "no_quote" | string;
    readonly noQuoteReason?: string | null;
    readonly quote?: {
      readonly sellAmount: string;
      readonly buyAmount: string;
      readonly feeAmount: string;
      readonly takerPays: string;
      readonly rateRay: string;
      readonly expiresAt: string;
      readonly orderDeadline: string;
      readonly latestOrderDeadline: string;
      readonly reactor: Address;
      readonly taker: Address;
      readonly orders?: ReadonlyArray<{
        readonly encodedOrder: Hex;
        readonly signature: Hex;
        readonly sellAmount: string;
        readonly buyAmount: string;
        readonly feeAmount: string;
        readonly maker: Address;
      }>;
    };
    readonly transactions?: {
      readonly approval?: TextileRfqTransaction;
      readonly swap: TextileRfqTransaction;
    };
  };
}

export interface TakerProof {
  readonly nonce: Hex;
  readonly issuedAt: number;
  readonly signature: Hex;
}

async function fetchJson<T>(url: string, init?: RequestInit, timeoutMs = 15_000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`Textile FX HTTP ${res.status} (${url}): ${text.slice(0, 300)}`);
    }
    return JSON.parse(text) as T;
  } finally {
    clearTimeout(timer);
  }
}

export async function getLiveCorridorTickers(baseCurrency?: string): Promise<TextileTicker[]> {
  const query = baseCurrency ? `?base=${encodeURIComponent(baseCurrency)}` : "";
  return fetchJson<TextileTicker[]>(`${TEXTILE_API_BASE}/tickers${query}`);
}

export async function getCeloCorridorLevels(chainId: number = TEXTILE_CELO_CONTRACTS.chainId): Promise<TextilePairDepth[]> {
  const res = await fetchJson<{ data: { pairs: TextilePairDepth[] } }>(
    `${TEXTILE_API_BASE}/v2/rfq/levels?chainId=${chainId}`,
  );
  return res.data.pairs;
}

export function validateRfqTokens(sellToken: Address, buyToken: Address): void {
  if (sellToken.toLowerCase() === buyToken.toLowerCase()) {
    throw new Error("sellToken and buyToken must be distinct");
  }
  if (isFeeCurrencyAdapter(sellToken) || isFeeCurrencyAdapter(buyToken)) {
    throw new Error("Refusing Celo fee-currency adapter address in Textile RFQ request");
  }
}

export async function previewCorridorQuote(params: {
  chainId?: number;
  sellToken: Address;
  buyToken: Address;
  sellAmount?: string;
  buyAmount?: string;
}): Promise<Record<string, unknown>> {
  const chainId = params.chainId ?? TEXTILE_CELO_CONTRACTS.chainId;
  validateRfqTokens(params.sellToken, params.buyToken);
  if ((params.sellAmount ? 1 : 0) + (params.buyAmount ? 1 : 0) !== 1) {
    throw new Error("Provide exactly one of sellAmount or buyAmount");
  }
  return fetchJson(`${TEXTILE_API_BASE}/v2/rfq/preview`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chainId,
      sellToken: params.sellToken,
      buyToken: params.buyToken,
      ...(params.sellAmount ? { sellAmount: params.sellAmount } : { buyAmount: params.buyAmount }),
    }),
  });
}

export async function signTakerControlProof(
  walletClient: WalletClient,
  taker: Address,
  chainId: number = TEXTILE_CELO_CONTRACTS.chainId,
): Promise<TakerProof> {
  if (!walletClient.account) {
    throw new Error("WalletClient must have an active account");
  }
  const nonce = toHex(crypto.randomBytes(32));
  const issuedAt = Date.now();
  const signature = await walletClient.signTypedData({
    account: walletClient.account,
    domain: {
      name: "Textile Taker Control",
      version: "1",
      chainId,
    },
    types: {
      TakerControl: [
        { name: "taker", type: "address" },
        { name: "chainId", type: "uint256" },
        { name: "nonce", type: "bytes32" },
        { name: "issuedAt", type: "uint256" },
      ],
    },
    primaryType: "TakerControl",
    message: {
      taker,
      chainId: BigInt(chainId),
      nonce,
      issuedAt: BigInt(issuedAt),
    },
  });
  return { nonce, issuedAt, signature };
}

export async function requestFirmCorridorQuote(params: {
  chainId?: number;
  sellToken: Address;
  buyToken: Address;
  sellAmount?: string;
  buyAmount?: string;
  taker: Address;
  takerProof?: TakerProof;
  apiKey?: string;
  attributionCodes?: string | readonly string[];
}): Promise<TextileFirmQuoteResponse> {
  const chainId = params.chainId ?? TEXTILE_CELO_CONTRACTS.chainId;
  validateRfqTokens(params.sellToken, params.buyToken);
  if ((params.sellAmount ? 1 : 0) + (params.buyAmount ? 1 : 0) !== 1) {
    throw new Error("Provide exactly one of sellAmount or buyAmount");
  }

  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (params.apiKey) {
    headers.Authorization = `Bearer ${params.apiKey}`;
  }

  const body: Record<string, unknown> = {
    chainId,
    sellToken: params.sellToken,
    buyToken: params.buyToken,
    taker: params.taker,
    ...(params.sellAmount ? { sellAmount: params.sellAmount } : { buyAmount: params.buyAmount }),
    // Partner API keys omit includeAttribution so our app ERC-8021 tag stays sole suffix.
    ...(!params.apiKey && params.takerProof ? { takerProof: params.takerProof } : {}),
  };

  // Official Textile v2 docs recommend a 75s client timeout on firm solicitation.
  const response = await fetchJson<TextileFirmQuoteResponse>(
    `${TEXTILE_API_BASE}/v2/rfq/request`,
    {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    },
    75_000,
  );

  if (response.data.transactions?.swap && params.attributionCodes) {
    return {
      data: {
        ...response.data,
        transactions: {
          ...response.data.transactions,
          swap: {
            ...response.data.transactions.swap,
            data: appendAttributionToCalldata(response.data.transactions.swap.data, params.attributionCodes),
          },
        },
      },
    };
  }
  return response;
}

export function isQuoteFresh(expiresAtIso: string, minRemainingMs = 5_000): boolean {
  const deadlineMs = Date.parse(expiresAtIso);
  if (Number.isNaN(deadlineMs)) return false;
  return deadlineMs - Date.now() > minRemainingMs;
}

export async function reportTextileSwapTx(rfqId: string, claimToken: string, txHash: Hex): Promise<unknown> {
  return fetchJson(`${TEXTILE_API_BASE}/v2/rfq/${encodeURIComponent(rfqId)}/submit`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Rfq-Claim": claimToken,
    },
    body: JSON.stringify({ txHash }),
  });
}

export async function getTextileRfqStatus(rfqId: string, claimToken: string): Promise<unknown> {
  return fetchJson(`${TEXTILE_API_BASE}/v2/rfq/${encodeURIComponent(rfqId)}`, {
    method: "GET",
    headers: { "X-Rfq-Claim": claimToken },
  });
}
