import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { HTTPFacilitatorClient, x402ResourceServer, type FacilitatorClient } from "@x402/core/server";
import { ExactEvmScheme } from "@x402/evm/exact/server";
import { paymentMiddleware } from "@x402/hono";
import { getAddress, parseUnits, type Address } from "viem";
import { deriveAppAttributionCode } from "./attribution.ts";
import { buildAgentManifest } from "./erc8004.ts";
import {
  getCeloCorridorLevels,
  getLiveCorridorTickers,
  previewCorridorQuote,
} from "./textile.ts";
import {
  CELO_MAINNET_ASSETS,
  CELO_SEPOLIA_ASSETS,
  TEXTILE_CELO_CONTRACTS,
  resolveCeloAsset,
  type SupportedNetwork,
} from "./tokens.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PAY_TO: Address = "0xb06D918ADdBA80DCce1C3073FEd260b306e048Fc";

export interface ServerOptions {
  readonly network?: SupportedNetwork;
  readonly sellerPayTo?: Address;
  readonly x402ApiKey?: string;
  readonly baseUrl?: string;
  readonly agentId?: number;
  readonly syncFacilitatorOnStart?: boolean;
  readonly facilitatorClient?: FacilitatorClient;
}

export function createCorridorServer(opts: ServerOptions = {}): { app: Hono; resourceServer: x402ResourceServer } {
  const network: SupportedNetwork =
    opts.network ?? (process.env.CELO_NETWORK === "celo" ? "celo" : "celo-sepolia");
  const sellerPayTo = getAddress(opts.sellerPayTo ?? process.env.SELLER_PAY_TO ?? DEFAULT_PAY_TO);
  const caip2Network = network === "celo" ? "eip155:42220" : "eip155:11142220";
  const facilitatorUrl =
    network === "celo" ? "https://api.x402.celo.org" : "https://api.x402.sepolia.celo.org";
  const usdcAsset = network === "celo" ? CELO_MAINNET_ASSETS.USDC : CELO_SEPOLIA_ASSETS.USDC;
  const attributionCode = deriveAppAttributionCode();
  const baseUrl = opts.baseUrl ?? process.env.PUBLIC_BASE_URL ?? "http://localhost:4020";

  const facilitator: FacilitatorClient =
    opts.facilitatorClient ??
    new HTTPFacilitatorClient({
      url: facilitatorUrl,
      ...(opts.x402ApiKey || process.env.X402_API_KEY
        ? {
            createAuthHeaders: async () => {
              const h = { "X-API-Key": (opts.x402ApiKey ?? process.env.X402_API_KEY)! };
              return { verify: h, settle: h, supported: h };
            },
          }
        : {}),
    });

  const resourceServer = new x402ResourceServer(facilitator);
  resourceServer.register("eip155:*", new ExactEvmScheme());

  const routes = {
    "GET /api/v1/quote": {
      accepts: [
        {
          scheme: "exact" as const,
          network: caip2Network as `${string}:${string}`,
          payTo: sellerPayTo,
          price: {
            amount: "10000", // $0.01 USDC (6 decimals)
            asset: usdcAsset.address,
            extra: { name: usdcAsset.eip712Name, version: usdcAsset.eip712Version },
          },
        },
      ],
      description: "Live Textile FX corridor payout plan and RFQ quote ($0.01 USDC via Celo x402)",
      mimeType: "application/json",
    },
  };

  const app = new Hono();

  app.get("/", (c) => {
    const htmlPath = path.resolve(__dirname, "..", "public", "index.html");
    const html = fs.readFileSync(htmlPath, "utf8");
    return c.html(html);
  });

  app.get("/health", (c) =>
    c.json({
      ok: true,
      name: "CorridorPay Agent",
      network,
      caip2: caip2Network,
      facilitatorUrl,
      sellerPayTo,
      attributionCode,
      reactor: TEXTILE_CELO_CONTRACTS.limitOrderReactor,
    }),
  );

  app.get("/.well-known/agent-card.json", (c) =>
    c.json(
      buildAgentManifest({
        name: "CorridorPay Agent",
        description:
          "Autonomous Celo treasury and stablecoin corridor agent integrating Altana session keys, Textile FX RFQ, ERC-8004 trust, ERC-8021 attribution, and x402 micro-billing.",
        baseUrl,
        network,
        agentId: opts.agentId,
      }),
    ),
  );

  app.get("/corridors", async (c) => {
    try {
      const [tickers, levels] = await Promise.all([
        getLiveCorridorTickers("USDT"),
        getCeloCorridorLevels(42220),
      ]);
      return c.json({ ok: true, chainId: 42220, pairCount: levels.length, tickers });
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 502);
    }
  });

  app.get("/corridors/preview", async (c) => {
    const sellSymbol = c.req.query("sell") ?? "USDT";
    const buySymbol = c.req.query("buy") ?? "cNGN";
    const humanAmount = c.req.query("amount") ?? "5";
    try {
      const sellAsset = resolveCeloAsset(sellSymbol, "celo");
      const buyAsset = resolveCeloAsset(buySymbol, "celo");
      const atomicSell = parseUnits(humanAmount, sellAsset.decimals).toString();
      const preview = await previewCorridorQuote({
        chainId: 42220,
        sellToken: sellAsset.address,
        buyToken: buyAsset.address,
        sellAmount: atomicSell,
      });
      return c.json({
        ok: true,
        sell: { symbol: sellAsset.symbol, address: sellAsset.address, atomicAmount: atomicSell },
        buy: { symbol: buyAsset.symbol, address: buyAsset.address },
        attributionCode,
        preview,
      });
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400);
    }
  });

  app.use(
    paymentMiddleware(routes, resourceServer, undefined, undefined, opts.syncFacilitatorOnStart ?? false),
  );

  app.get("/api/v1/quote", async (c) => {
    const sellSymbol = c.req.query("sell") ?? "USDT";
    const buySymbol = c.req.query("buy") ?? "cNGN";
    const humanAmount = c.req.query("amount") ?? "5";
    const sellAsset = resolveCeloAsset(sellSymbol, "celo");
    const buyAsset = resolveCeloAsset(buySymbol, "celo");
    const atomicSell = parseUnits(humanAmount, sellAsset.decimals).toString();
    const preview = await previewCorridorQuote({
      chainId: 42220,
      sellToken: sellAsset.address,
      buyToken: buyAsset.address,
      sellAmount: atomicSell,
    });
    return c.json({
      paidVia: "x402",
      network: caip2Network,
      sellerPayTo,
      attributionCode,
      corridor: `${sellAsset.symbol}->${buyAsset.symbol}`,
      sellAmountAtomic: atomicSell,
      preview,
    });
  });

  return { app, resourceServer };
}

export function createCorridorApp(opts: ServerOptions = {}): Hono {
  return createCorridorServer(opts).app;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const port = Number(process.env.PORT ?? 4020);
  const { app, resourceServer } = createCorridorServer({ syncFacilitatorOnStart: true });
  await resourceServer.initialize().catch((err) => {
    console.warn("Facilitator sync deferred:", err instanceof Error ? err.message : String(err));
  });
  serve({ fetch: app.fetch, port }, (info) => {
    console.log(`CorridorPay x402 server listening on http://localhost:${info.port}`);
  });
}
