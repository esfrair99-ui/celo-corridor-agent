import {
  CELO,
  CELO_SEPOLIA,
  createClient,
  signerFromPrivateKey,
  type Call,
  type Client,
  type ExecuteResult,
  type GrantSessionResult,
  type Session,
  type SessionPermissions,
  type Wallet,
} from "@altananetwork/sdk";
import type { Address, Hex } from "viem";
import { appendAttributionToCalldata, deriveAppAttributionCode } from "./attribution.ts";
import {
  CELO_MAINNET_ASSETS,
  CELO_SEPOLIA_ASSETS,
  PERMIT2_ADDRESS,
  TEXTILE_CELO_CONTRACTS,
  type SupportedNetwork,
} from "./tokens.ts";

export interface CorridorPolicyConfig {
  readonly network: SupportedNetwork;
  /** Daily spend limit in base units (e.g. 6 decimals for USDT/USDC). */
  readonly dailySpendLimitAtomic: bigint;
  /** Token subject to the daily spend limit; defaults to USDT (mainnet) or USDC (sepolia). */
  readonly spendToken?: Address;
  /** Additional contract targets allowed alongside Textile Reactor + Permit2. */
  readonly extraAllowedTargets?: readonly Address[];
  /** Session lifetime in seconds; defaults to 24 hours. */
  readonly ttlSeconds?: number;
}

export function buildAltanaAppCode(customCode?: string): string {
  const candidate = customCode ?? deriveAppAttributionCode();
  return candidate.toLowerCase().replace(/[^a-z0-9_]/g, "_").slice(0, 32);
}

export function createCorridorAltanaClient(opts: {
  network?: SupportedNetwork;
  appCode?: string;
  agentName?: string;
  agentDescription?: string;
  agentEndpoint?: string;
}): Client {
  const chains = opts.network === "celo-sepolia" ? [CELO_SEPOLIA] : opts.network === "celo" ? [CELO] : [CELO, CELO_SEPOLIA];
  const defaultChainId = opts.network === "celo-sepolia" ? CELO_SEPOLIA.chainId : CELO.chainId;

  return createClient({
    chains,
    defaultChainId,
    appCode: buildAltanaAppCode(opts.appCode),
    agentIdentity: {
      name: opts.agentName ?? "CorridorPay Agent",
      description:
        opts.agentDescription ??
        "Autonomous stablecoin treasury and FX remittance payout agent on Celo using Textile FX and x402.",
      endpoint: opts.agentEndpoint ?? "https://corridorpay.example",
    },
  });
}

/**
 * Builds an on-chain enforceable Altana session policy scoped exclusively to:
 * 1. `approve(address,uint256)` on the designated funding token (e.g. USDT/USDC)
 * 2. Permit2 + Textile FX `LimitOrderReactor` calls
 * 3. Any explicit allowlisted x402 / payout targets
 * 4. A hard per-day spend cap on the funding token
 */
export function buildCorridorSessionPermissions(config: CorridorPolicyConfig): {
  permissions: SessionPermissions;
  expiry: number;
} {
  const defaultToken =
    config.network === "celo" ? CELO_MAINNET_ASSETS.USDT.address : CELO_SEPOLIA_ASSETS.USDC.address;
  const spendToken = config.spendToken ?? defaultToken;
  const ttl = config.ttlSeconds ?? 24 * 60 * 60;

  if (config.dailySpendLimitAtomic <= 0n) {
    throw new Error("dailySpendLimitAtomic must be positive");
  }
  if (ttl <= 60 || ttl > 30 * 24 * 60 * 60) {
    throw new Error("ttlSeconds must be between 61s and 30d");
  }

  const calls: Array<{ to: Address } | { to: Address; signature: string }> = [
    { to: spendToken, signature: "approve(address,uint256)" },
    { to: spendToken, signature: "transfer(address,uint256)" },
    { to: PERMIT2_ADDRESS },
    { to: TEXTILE_CELO_CONTRACTS.limitOrderReactor },
  ];

  for (const extra of config.extraAllowedTargets ?? []) {
    calls.push({ to: extra });
  }

  return {
    permissions: {
      calls,
      spend: [
        {
          token: spendToken,
          limit: config.dailySpendLimitAtomic,
          period: "day",
        },
      ],
    },
    expiry: Math.floor(Date.now() / 1000) + ttl,
  };
}

export async function provisionSmartWalletAndSession(params: {
  client: Client;
  adminPrivateKey: Hex;
  sessionPrivateKey?: Hex;
  policy: CorridorPolicyConfig;
  feeToken?: Address;
}): Promise<{ wallet: Wallet; grant: GrantSessionResult }> {
  const adminSigner = signerFromPrivateKey(params.adminPrivateKey);
  const wallet = await params.client.createWallet({ signer: adminSigner });
  const { permissions, expiry } = buildCorridorSessionPermissions(params.policy);
  const chainId = params.policy.network === "celo-sepolia" ? CELO_SEPOLIA.chainId : CELO.chainId;

  const grant = await params.client.grantSession({
    wallet,
    signer: adminSigner,
    chainId,
    permissions,
    expiry,
    ...(params.sessionPrivateKey ? { sessionSigner: signerFromPrivateKey(params.sessionPrivateKey) } : {}),
    ...(params.feeToken ? { feeToken: params.feeToken } : {}),
  });

  if (grant.status !== "granted") {
    throw new Error(`Altana session grant failed: ${JSON.stringify(grant.legs)}`);
  }
  return { wallet, grant };
}

export async function executeSessionCorridorCalls(params: {
  client: Client;
  session: Session;
  calls: readonly Call[];
  network: SupportedNetwork;
  attributionCodes?: string | readonly string[];
  feeToken?: Address;
}): Promise<ExecuteResult> {
  const chainId = params.network === "celo-sepolia" ? CELO_SEPOLIA.chainId : CELO.chainId;
  const taggedCalls = params.attributionCodes
    ? params.calls.map((c) => ({
        ...c,
        data: c.data ? appendAttributionToCalldata(c.data, params.attributionCodes!) : c.data,
      }))
    : params.calls;

  return params.client.execute({
    session: params.session,
    calls: taggedCalls,
    chainId,
    ...(params.feeToken ? { feeToken: params.feeToken } : {}),
  });
}

export async function fetchPaidResourceWithSession(params: {
  client: Client;
  session: Session;
  url: string;
  network: SupportedNetwork;
  init?: RequestInit;
}): Promise<Response> {
  const chainId = params.network === "celo-sepolia" ? CELO_SEPOLIA.chainId : CELO.chainId;
  return params.client.fetchWithX402({
    session: params.session,
    url: params.url,
    chainId,
    init: params.init,
    checkApprovals: true,
    checkSpendCap: true,
  });
}
