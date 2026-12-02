import test from "node:test";
import assert from "node:assert/strict";
import { encodeFunctionData, erc20Abi, parseUnits } from "viem";
import {
  buildCorridorSessionPermissions,
  createCorridorAltanaClient,
  buildAltanaAppCode,
} from "../src/altana.ts";
import {
  appendAttributionToCalldata,
  deriveAppAttributionCode,
  inspectCalldataAttribution,
} from "../src/attribution.ts";
import { buildAgentManifest, encodeOnchainDataUriManifest } from "../src/erc8004.ts";
import { createCorridorServer } from "../src/server.ts";
import { isQuoteFresh, validateRfqTokens } from "../src/textile.ts";
import {
  CELO_MAINNET_ASSETS,
  PERMIT2_ADDRESS,
  TEXTILE_CELO_CONTRACTS,
  isFeeCurrencyAdapter,
  resolveCeloAsset,
} from "../src/tokens.ts";

test("ERC-8021 attribution suffix encodes cleanly and is idempotent", () => {
  const code = deriveAppAttributionCode("corridorpay/celo-corridor-agent");
  assert.ok(code.startsWith("celo_"));

  const baseCalldata = encodeFunctionData({
    abi: erc20Abi,
    functionName: "approve",
    args: [TEXTILE_CELO_CONTRACTS.limitOrderReactor, 1_000_000n],
  });

  const tagged = appendAttributionToCalldata(baseCalldata, code);
  assert.notEqual(tagged, baseCalldata);
  assert.ok(tagged.startsWith(baseCalldata));

  const decoded = inspectCalldataAttribution(tagged);
  assert.ok(decoded !== null);
  assert.deepEqual(decoded.codes, [code]);

  // Calling append a second time must not double-append suffixes.
  const taggedTwice = appendAttributionToCalldata(tagged, code);
  assert.equal(taggedTwice, tagged);
});

test("Asset registry rejects Celo 18-decimal fee-currency adapters", () => {
  assert.equal(isFeeCurrencyAdapter("0x0E2A3e05bc9A16F5292A6170456A710cb89C6f72"), true);
  assert.equal(isFeeCurrencyAdapter(CELO_MAINNET_ASSETS.USDT.address), false);

  assert.throws(
    () =>
      validateRfqTokens(
        "0x0E2A3e05bc9A16F5292A6170456A710cb89C6f72",
        CELO_MAINNET_ASSETS.cNGN.address,
      ),
    /fee-currency adapter/,
  );

  assert.throws(
    () => validateRfqTokens(CELO_MAINNET_ASSETS.USDT.address, CELO_MAINNET_ASSETS.USDT.address),
    /distinct/,
  );

  const idrx = resolveCeloAsset("IDRX", "celo");
  assert.equal(idrx.decimals, 2);
});

test("Altana session policy strictly scopes contracts, daily cap, and expiry", () => {
  const cap = parseUnits("25", 6);
  const { permissions, expiry } = buildCorridorSessionPermissions({
    network: "celo",
    dailySpendLimitAtomic: cap,
    ttlSeconds: 3600,
  });

  assert.ok(permissions.calls && permissions.calls.length >= 4);
  const targets = permissions.calls.map((c) => ("to" in c ? c.to.toLowerCase() : ""));
  assert.ok(targets.includes(TEXTILE_CELO_CONTRACTS.limitOrderReactor.toLowerCase()));
  assert.ok(targets.includes(PERMIT2_ADDRESS.toLowerCase()));
  assert.equal(permissions.spend?.[0]?.limit, cap);
  assert.equal(permissions.spend?.[0]?.period, "day");
  assert.ok(expiry > Math.floor(Date.now() / 1000) + 3500);

  const client = createCorridorAltanaClient({ network: "celo-sepolia" });
  assert.equal(client.defaultChainId, 11142220);
  assert.ok(buildAltanaAppCode().length <= 32);
});

test("ERC-8004 manifest encodes valid base64 data URI and validates freshness", () => {
  const manifest = buildAgentManifest({
    name: "CorridorPay Agent",
    description: "Test manifest",
    baseUrl: "https://corridorpay.example",
    network: "celo",
    agentId: 42,
  });
  assert.equal(manifest.x402Support, true);
  assert.equal(manifest.registrations?.[0]?.agentId, 42);

  const uri = encodeOnchainDataUriManifest(manifest);
  assert.ok(uri.startsWith("data:application/json;base64,"));
  const decoded = JSON.parse(Buffer.from(uri.split(",")[1], "base64").toString("utf8"));
  assert.equal(decoded.name, "CorridorPay Agent");

  assert.equal(isQuoteFresh(new Date(Date.now() + 60_000).toISOString()), true);
  assert.equal(isQuoteFresh(new Date(Date.now() - 1_000).toISOString()), false);
});

test("Hono x402 server serves health, dashboard, ERC-8004 card, and gates /api/v1/quote with 402", async () => {
  const { app, resourceServer } = createCorridorServer({
    network: "celo-sepolia",
    syncFacilitatorOnStart: false,
  });
  await resourceServer.initialize();

  const healthRes = await app.request("/health");
  assert.equal(healthRes.status, 200);
  const healthJson = (await healthRes.json()) as { ok: boolean; sellerPayTo: string; attributionCode: string };
  assert.equal(healthJson.ok, true);
  assert.equal(healthJson.sellerPayTo, "0xb06D918ADdBA80DCce1C3073FEd260b306e048Fc");
  assert.ok(healthJson.attributionCode.startsWith("celo_"));

  const cardRes = await app.request("/.well-known/agent-card.json");
  assert.equal(cardRes.status, 200);
  const card = (await cardRes.json()) as { x402Support: boolean; services: unknown[] };
  assert.equal(card.x402Support, true);
  assert.ok(card.services.length >= 3);

  const uiRes = await app.request("/");
  assert.equal(uiRes.status, 200);
  const uiHtml = await uiRes.text();
  assert.ok(uiHtml.includes("CorridorPay Agent"));

  // Unpaid call to protected endpoint must return 402 Payment Required.
  const unpaidRes = await app.request("/api/v1/quote?sell=USDT&buy=cNGN&amount=5");
  assert.equal(unpaidRes.status, 402);
});
