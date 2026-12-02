# CorridorPay Agent — Autonomous Celo Stablecoin Corridor & Treasury Agent

Built for the **Loops House: Agents Open for Business** hackathon (`2026-11-20` to `2026-12-07`), targeting:
- **Track 1 — Stablecoin Corridors (Textile FX)**: non-custodial RFQ quotes and payouts from USD₮/USDC into local currency stablecoins (`cNGN`, `wBRL`, `wARS`, `wMXN`, `wCOP`, `IDRX`) on Celo mainnet (`42220`).
- **Track 4 — Altana Smart Agentic Wallets + x402**: agent operations bounded on-chain via Altana session keys (explicit daily USD₮/USDC spend cap, allowlisted targets only: Textile `LimitOrderReactor`, `Permit2`, ERC-20 `approve`), automatic **ERC-8004** identity registration, **ERC-8021** `@celo/attribution-tags` calldata suffixes, and an **x402-monetized quote/routing HTTP API** (`$0.01 USDC` per request).

## Quick Verification

```bash
npm install
npm run typecheck
npm test
npm run demo -- status
npm run demo -- preview --sell USDT --buy cNGN --amount 5
```

## Live Submission Checklist (Zero Capital Needed)

1. Push this directory as a public GitHub repository.
2. Claim free Celo mainnet hackathon starter funds (valid through Dec 7, 2026):
   - **CELO (0.25 CELO)**: `https://app.faucetdrops.io/faucet/celo-agentic-hackathons-celo-3585` (code: `PM2M4C`)
   - **USD₮ (0.10 USD₮)**: `https://app.faucetdrops.io/faucet/celo-agentic-hackathons-usdt-c654` (code: `QXO4ND`)
3. Set `ALTANA_ADMIN_PRIVATE_KEY` (or fund the Altana wallet created by `provisionSmartWalletAndSession`), set `SELLER_PAY_TO`, and run:
   ```bash
   CELO_NETWORK=celo npm run demo -- execute --sell USDT --buy cNGN --amount 1
   ```
   This grants the session on Celo, registers the agent on **ERC-8004** (`0x8004A169FB4a3325136EB29fA0ceB6D2e539a432`), appends the **ERC-8021** attribution suffix to `transactions.swap.data`, executes inside the on-chain session cap, and submits the transaction hash to Textile FX.
4. Enroll & submit your GitHub repo + Celo payout address (`0xb06D918ADdBA80DCce1C3073FEd260b306e048Fc`) at `https://www.loops.house/agents-open-for-business` before **December 7, 2026 09:00 UTC**.
