import { createPublicClient, createWalletClient, formatUnits, http, parseUnits, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { celo, celoSepolia } from "viem/chains";
import {
  buildCorridorSessionPermissions,
  createCorridorAltanaClient,
  executeSessionCorridorCalls,
  provisionSmartWalletAndSession,
} from "./altana.ts";
import { deriveAppAttributionCode, inspectCalldataAttribution } from "./attribution.ts";
import { buildAgentManifest, encodeOnchainDataUriManifest, readAgentReputation } from "./erc8004.ts";
import {
  getCeloCorridorLevels,
  getLiveCorridorTickers,
  isQuoteFresh,
  previewCorridorQuote,
  reportTextileSwapTx,
  requestFirmCorridorQuote,
  signTakerControlProof,
} from "./textile.ts";
import { ERC8004_DEPLOYMENTS, resolveCeloAsset, type SupportedNetwork } from "./tokens.ts";

function parseFlag(args: string[], flag: string, fallback: string): string {
  const idx = args.indexOf(flag);
  return idx !== -1 && idx + 1 < args.length ? args[idx + 1] : fallback;
}

async function cmdStatus() {
  const network: SupportedNetwork = process.env.CELO_NETWORK === "celo" ? "celo" : "celo-sepolia";
  const attributionCode = deriveAppAttributionCode();
  console.log("=== CorridorPay Celo Agent Status ===");
  console.log("Target Network     :", network);
  console.log("ERC-8021 App Code  :", attributionCode);
  console.log("ERC-8004 Identity  :", ERC8004_DEPLOYMENTS[network].identityRegistry);

  const [tickers, levels] = await Promise.all([
    getLiveCorridorTickers("USDT"),
    getCeloCorridorLevels(42220),
  ]);
  console.log(`Live Celo RFQ pairs: ${levels.length}`);
  for (const t of tickers.slice(0, 6)) {
    console.log(`  - ${t.ticker_id.padEnd(10)} bid=${t.bid} ask=${t.ask} last=${t.last_price}`);
  }
}

async function cmdPreview(args: string[]) {
  const sellSym = parseFlag(args, "--sell", "USDT");
  const buySym = parseFlag(args, "--buy", "cNGN");
  const humanAmount = parseFlag(args, "--amount", "5");

  const sellAsset = resolveCeloAsset(sellSym, "celo");
  const buyAsset = resolveCeloAsset(buySym, "celo");
  const sellAtomic = parseUnits(humanAmount, sellAsset.decimals).toString();

  console.log(`Previewing Textile FX Celo quote: ${humanAmount} ${sellAsset.symbol} -> ${buyAsset.symbol}`);
  const preview = await previewCorridorQuote({
    chainId: 42220,
    sellToken: sellAsset.address,
    buyToken: buyAsset.address,
    sellAmount: sellAtomic,
  });
  console.log(JSON.stringify(preview, null, 2));

  const { permissions, expiry } = buildCorridorSessionPermissions({
    network: "celo",
    dailySpendLimitAtomic: parseUnits("25", 6),
    spendToken: sellAsset.address,
  });
  console.log("\nEnforced Altana Session Policy:");
  console.log("  Allowed Targets:", permissions.calls?.map((c) => ("to" in c ? c.to : "")));
  console.log("  Daily Cap Token:", sellAsset.symbol, formatUnits(25_000_000n, 6));
  console.log("  Session Expiry :", new Date(expiry * 1000).toISOString());

  const manifest = buildAgentManifest({
    name: "CorridorPay Agent",
    description: "Autonomous Celo FX & x402 remittance agent",
    baseUrl: "https://corridorpay.example",
    network: "celo",
  });
  console.log("  ERC-8004 Manifest Bytes:", encodeOnchainDataUriManifest(manifest).length);
}

async function cmdReputation(args: string[]) {
  const network: SupportedNetwork = parseFlag(args, "--network", "celo") === "celo" ? "celo" : "celo-sepolia";
  const agentIdStr = parseFlag(args, "--agent-id", "1");
  const chain = network === "celo" ? celo : celoSepolia;
  const client = createPublicClient({ chain, transport: http() });
  const reader: Parameters<typeof readAgentReputation>[0] = (req) =>
    client.readContract(req as never) as Promise<never>;
  const rep = await readAgentReputation(reader, BigInt(agentIdStr), network);
  console.log("ERC-8004 Reputation:", rep);
}

async function cmdExecute(args: string[]) {
  const adminKey = process.env.ALTANA_ADMIN_PRIVATE_KEY as Hex | undefined;
  if (!adminKey) {
    throw new Error("Set ALTANA_ADMIN_PRIVATE_KEY (0x...) funded via the Celo hackathon faucet before executing");
  }
  const sellSym = parseFlag(args, "--sell", "USDT");
  const buySym = parseFlag(args, "--buy", "cNGN");
  const humanAmount = parseFlag(args, "--amount", "1");
  const attributionCode = deriveAppAttributionCode();

  const sellAsset = resolveCeloAsset(sellSym, "celo");
  const buyAsset = resolveCeloAsset(buySym, "celo");
  const sellAtomic = parseUnits(humanAmount, sellAsset.decimals);

  const altana = createCorridorAltanaClient({ network: "celo", appCode: attributionCode });
  const { wallet, grant } = await provisionSmartWalletAndSession({
    client: altana,
    adminPrivateKey: adminKey,
    policy: {
      network: "celo",
      dailySpendLimitAtomic: sellAtomic * 2n,
      spendToken: sellAsset.address,
    },
  });

  const takerAccount = privateKeyToAccount(adminKey);
  const walletClient = createWalletClient({ account: takerAccount, chain: celo, transport: http() });
  const proof = await signTakerControlProof(walletClient, wallet.address, 42220);

  const firm = await requestFirmCorridorQuote({
    chainId: 42220,
    sellToken: sellAsset.address,
    buyToken: buyAsset.address,
    sellAmount: sellAtomic.toString(),
    taker: wallet.address,
    takerProof: proof,
    attributionCodes: [attributionCode],
  });

  const quote = firm.data.quote;
  const swapTx = firm.data.transactions?.swap;
  if (firm.data.status !== "quoted" || !quote || !swapTx) {
    throw new Error(`No firm quote received: ${firm.data.status} (${firm.data.noQuoteReason ?? "unknown"})`);
  }
  if (!isQuoteFresh(quote.expiresAt)) {
    throw new Error(`Quote expired at ${quote.expiresAt}; aborting broadcast`);
  }

  console.log("Decoded attribution in swap calldata:", inspectCalldataAttribution(swapTx.data));
  const calls = [];
  if (firm.data.transactions?.approval) {
    calls.push({
      to: firm.data.transactions.approval.to,
      data: firm.data.transactions.approval.data,
      value: BigInt(firm.data.transactions.approval.value || "0"),
    });
  }
  calls.push({
    to: swapTx.to,
    data: swapTx.data,
    value: BigInt(swapTx.value || "0"),
  });

  const result = await executeSessionCorridorCalls({
    client: altana,
    session: grant,
    calls,
    network: "celo",
    attributionCodes: [attributionCode],
  });

  console.log("Executed tagged Textile FX swap via Altana session:", result.transactionHash);
  if (result.transactionHash) {
    await reportTextileSwapTx(firm.data.rfqId, firm.data.claimToken, result.transactionHash);
  }
}

const [, , subcommand = "status", ...rest] = process.argv;
switch (subcommand) {
  case "status":
    await cmdStatus();
    break;
  case "preview":
    await cmdPreview(rest);
    break;
  case "reputation":
    await cmdReputation(rest);
    break;
  case "execute":
    await cmdExecute(rest);
    break;
  default:
    console.error(`Unknown subcommand "${subcommand}". Use: status | preview | reputation | execute`);
    process.exitCode = 1;
}
