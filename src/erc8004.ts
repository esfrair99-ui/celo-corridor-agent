import { formatUnits, type Address } from "viem";
import { ERC8004_DEPLOYMENTS, type SupportedNetwork } from "./tokens.ts";

export interface AgentRegistrationManifest {
  readonly type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1";
  readonly name: string;
  readonly description: string;
  readonly image?: string;
  readonly services: ReadonlyArray<{
    readonly name: string;
    readonly endpoint: string;
    readonly version?: string;
  }>;
  readonly x402Support: true;
  readonly active: boolean;
  readonly supportedTrust: readonly string[];
  readonly registrations?: ReadonlyArray<{
    readonly agentId: number;
    readonly agentRegistry: string;
  }>;
}

export const ERC8004_IDENTITY_ABI = [
  {
    type: "function",
    name: "register",
    stateMutability: "nonpayable",
    inputs: [{ name: "agentURI", type: "string" }],
    outputs: [{ name: "agentId", type: "uint256" }],
  },
  {
    type: "function",
    name: "setAgentURI",
    stateMutability: "nonpayable",
    inputs: [
      { name: "agentId", type: "uint256" },
      { name: "newURI", type: "string" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "tokenURI",
    stateMutability: "view",
    inputs: [{ name: "tokenId", type: "uint256" }],
    outputs: [{ name: "", type: "string" }],
  },
  {
    type: "event",
    name: "Registered",
    inputs: [
      { name: "agentId", type: "uint256", indexed: true },
      { name: "agentURI", type: "string", indexed: false },
      { name: "owner", type: "address", indexed: true },
    ],
  },
] as const;

export const ERC8004_REPUTATION_ABI = [
  {
    type: "function",
    name: "getClients",
    stateMutability: "view",
    inputs: [{ name: "agentId", type: "uint256" }],
    outputs: [{ name: "", type: "address[]" }],
  },
  {
    type: "function",
    name: "getSummary",
    stateMutability: "view",
    inputs: [
      { name: "agentId", type: "uint256" },
      { name: "clients", type: "address[]" },
      { name: "tag1", type: "string" },
      { name: "tag2", type: "string" },
    ],
    outputs: [
      { name: "count", type: "uint64" },
      { name: "value", type: "int128" },
      { name: "valueDecimals", type: "uint8" },
    ],
  },
] as const;

export function buildAgentManifest(params: {
  name: string;
  description: string;
  baseUrl: string;
  network?: SupportedNetwork;
  agentId?: number;
}): AgentRegistrationManifest {
  const net = params.network ?? "celo";
  const registry = ERC8004_DEPLOYMENTS[net];
  return {
    type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
    name: params.name,
    description: params.description,
    services: [
      { name: "web", endpoint: params.baseUrl },
      { name: "A2A", endpoint: `${params.baseUrl.replace(/\/$/, "")}/.well-known/agent-card.json`, version: "0.3.0" },
      { name: "x402", endpoint: `${params.baseUrl.replace(/\/$/, "")}/api/v1/quote` },
    ],
    x402Support: true,
    active: true,
    supportedTrust: ["reputation"],
    ...(params.agentId !== undefined
      ? {
          registrations: [
            {
              agentId: params.agentId,
              agentRegistry: `${registry.caip2}:${registry.identityRegistry}`,
            },
          ],
        }
      : {}),
  };
}

export function encodeOnchainDataUriManifest(manifest: AgentRegistrationManifest): string {
  const json = JSON.stringify(manifest);
  const b64 = Buffer.from(json, "utf8").toString("base64");
  return `data:application/json;base64,${b64}`;
}

export interface ReputationSummary {
  readonly agentId: string;
  readonly reviewCount: number;
  readonly formattedScore: string | null;
}

export async function readAgentReputation(
  readContract: <T>(args: {
    address: Address;
    abi: typeof ERC8004_REPUTATION_ABI;
    functionName: string;
    args: readonly unknown[];
  }) => Promise<T>,
  agentId: bigint,
  network: SupportedNetwork = "celo",
  tag1 = "starred",
): Promise<ReputationSummary> {
  const repAddr = ERC8004_DEPLOYMENTS[network].reputationRegistry;
  const clients = await readContract<Address[]>({
    address: repAddr,
    abi: ERC8004_REPUTATION_ABI,
    functionName: "getClients",
    args: [agentId],
  });

  if (clients.length === 0) {
    return { agentId: agentId.toString(), reviewCount: 0, formattedScore: null };
  }

  const [count, value, decimals] = await readContract<readonly [bigint, bigint, number]>({
    address: repAddr,
    abi: ERC8004_REPUTATION_ABI,
    functionName: "getSummary",
    args: [agentId, clients, tag1, ""],
  });

  if (count === 0n) {
    return { agentId: agentId.toString(), reviewCount: 0, formattedScore: null };
  }

  return {
    agentId: agentId.toString(),
    reviewCount: Number(count),
    formattedScore: formatUnits(value, decimals),
  };
}
