import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import net from "node:net";
import {
  createPublicClient,
  createWalletClient,
  encodeFunctionData,
  erc20Abi,
  http,
  parseEther,
  parseEventLogs,
  type Hex,
} from "viem";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { celo } from "viem/chains";
import { verifyTx } from "@celo/attribution-tags";
import { appendAttributionToCalldata, deriveAppAttributionCode } from "../src/attribution.ts";
import {
  ERC8004_IDENTITY_ABI,
  buildAgentManifest,
  encodeOnchainDataUriManifest,
} from "../src/erc8004.ts";
import { createCorridorServer } from "../src/server.ts";
import {
  CELO_MAINNET_ASSETS,
  ERC8004_DEPLOYMENTS,
  TEXTILE_CELO_CONTRACTS,
} from "../src/tokens.ts";

const ANVIL_BIN =
  process.env.ANVIL_PATH ??
  "C:\\Users\\Arztrexthic\\.gemini\\antigravity\\scratch\\tools\\foundry\\anvil.exe";
const CELO_RPC_UPSTREAM = process.env.CELO_RPC_URL ?? "https://forno.celo.org";

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (!addr || typeof addr === "string") {
        srv.close();
        reject(new Error("Could not allocate local port"));
        return;
      }
      const { port } = addr;
      srv.close(() => resolve(port));
    });
  });
}

async function waitForRpcReady(rpcUrl: string, timeoutMs = 25_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(rpcUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
      });
      if (res.ok) return;
    } catch {
      // retry until timeout
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Anvil fork did not become ready within ${timeoutMs}ms`);
}

async function main() {
  const forkPort = await getFreePort();
  const forkRpc = `http://127.0.0.1:${forkPort}`;
  console.log(`Starting local Celo Mainnet Anvil fork on ${forkRpc} (upstream: ${CELO_RPC_UPSTREAM})...`);

  const anvil = spawn(
    ANVIL_BIN,
    ["--fork-url", CELO_RPC_UPSTREAM, "--port", String(forkPort), "--host", "127.0.0.1", "--silent"],
    { stdio: ["ignore", "pipe", "pipe"] },
  );

  try {
    await waitForRpcReady(forkRpc);
    const chainIdRes = await fetch(forkRpc, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "eth_chainId", params: [] }),
    }).then((r) => r.json() as Promise<{ result: Hex }>);
    assert.equal(BigInt(chainIdRes.result), 42220n, "Fork chainId must equal Celo mainnet (42220)");

    const key = generatePrivateKey();
    const account = privateKeyToAccount(key);
    const publicClient = createPublicClient({ chain: celo, transport: http(forkRpc) });
    const walletClient = createWalletClient({ account, chain: celo, transport: http(forkRpc) });

    // Fund test signer on the local Anvil fork only.
    const setBal = await fetch(forkRpc, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "anvil_setBalance",
        params: [account.address, `0x${parseEther("10").toString(16)}`],
      }),
    });
    assert.equal(setBal.ok, true);

    // 1. Verify canonical USDT decimals on forked Celo mainnet (must be 6, not 18-decimal adapter).
    const usdtDecimals = await publicClient.readContract({
      address: CELO_MAINNET_ASSETS.USDT.address,
      abi: erc20Abi,
      functionName: "decimals",
    });
    assert.equal(usdtDecimals, 6);
    console.log("✔ Forked Celo USDT contract verified (decimals = 6)");

    // 2. Register agent on real Celo mainnet ERC-8004 Identity Registry (on fork).
    const manifest = buildAgentManifest({
      name: "CorridorPay Agent",
      description: "Fork-verified autonomous Celo FX & x402 agent",
      baseUrl: "http://127.0.0.1:4020",
      network: "celo",
    });
    const manifestUri = encodeOnchainDataUriManifest(manifest);

    const registerCalldata = encodeFunctionData({
      abi: ERC8004_IDENTITY_ABI,
      functionName: "register",
      args: [manifestUri],
    });
    const attributionCode = deriveAppAttributionCode();
    const taggedRegisterCalldata = appendAttributionToCalldata(registerCalldata, attributionCode);

    const regHash = await walletClient.sendTransaction({
      to: ERC8004_DEPLOYMENTS.celo.identityRegistry,
      data: taggedRegisterCalldata,
    });
    const regReceipt = await publicClient.waitForTransactionReceipt({ hash: regHash });
    assert.equal(regReceipt.status, "success");

    const regEvents = parseEventLogs({
      abi: ERC8004_IDENTITY_ABI,
      eventName: "Registered",
      logs: regReceipt.logs,
    });
    assert.equal(regEvents.length, 1);
    const agentId = regEvents[0].args.agentId;
    const storedUri = await publicClient.readContract({
      address: ERC8004_DEPLOYMENTS.celo.identityRegistry,
      abi: ERC8004_IDENTITY_ABI,
      functionName: "tokenURI",
      args: [agentId],
    });
    assert.equal(storedUri, manifestUri);
    console.log(`✔ Registered agent #${agentId} on forked Celo ERC-8004 Identity Registry`);

    // 3. Verify official @celo/attribution-tags indexer validates the mined tx on-chain!
    const verifiedRegAttr = await verifyTx({ client: publicClient, hash: regHash });
    assert.ok(verifiedRegAttr !== null);
    assert.deepEqual(verifiedRegAttr.codes, [attributionCode]);
    console.log(`✔ verifyTx() decoded ERC-8021 code "${verifiedRegAttr.codes[0]}" from mined tx ${regHash}`);

    // 4. Send ERC-8021 tagged USDT approve() for Textile LimitOrderReactor & verify via verifyTx().
    const approveData = encodeFunctionData({
      abi: erc20Abi,
      functionName: "approve",
      args: [TEXTILE_CELO_CONTRACTS.limitOrderReactor, 5_000_000n],
    });
    const taggedApproveData = appendAttributionToCalldata(approveData, attributionCode);
    const approveHash = await walletClient.sendTransaction({
      to: CELO_MAINNET_ASSETS.USDT.address,
      data: taggedApproveData,
    });
    const approveReceipt = await publicClient.waitForTransactionReceipt({ hash: approveHash });
    assert.equal(approveReceipt.status, "success");

    const allowance = await publicClient.readContract({
      address: CELO_MAINNET_ASSETS.USDT.address,
      abi: erc20Abi,
      functionName: "allowance",
      args: [account.address, TEXTILE_CELO_CONTRACTS.limitOrderReactor],
    });
    assert.equal(allowance, 5_000_000n);
    const verifiedApproveAttr = await verifyTx({ client: publicClient, hash: approveHash });
    assert.deepEqual(verifiedApproveAttr?.codes, [attributionCode]);
    console.log("✔ Tagged USDT approval for Textile LimitOrderReactor verified on-chain (allowance = 5_000_000)");

    // 5. Verify Hono + x402 resource server routes cleanly in fork context.
    const { app, resourceServer } = createCorridorServer({
      network: "celo-sepolia",
      agentId: Number(agentId),
      syncFacilitatorOnStart: false,
    });
    await resourceServer.initialize();
    const cardRes = await app.request("/.well-known/agent-card.json");
    assert.equal(cardRes.status, 200);
    const card = (await cardRes.json()) as { registrations?: Array<{ agentId: number }> };
    assert.equal(card.registrations?.[0]?.agentId, Number(agentId));

    const quote402 = await app.request("/api/v1/quote?sell=USDT&buy=cNGN&amount=5");
    assert.equal(quote402.status, 402);
    assert.ok(quote402.headers.has("payment-required") || quote402.headers.has("PAYMENT-REQUIRED"));
    console.log("✔ Full Celo Mainnet Anvil fork E2E verification passed.");
  } finally {
    anvil.kill();
  }
}

await main();
