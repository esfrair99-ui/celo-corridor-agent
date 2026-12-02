import type { Address } from "viem";

/**
 * Verified contract and token registry for Celo Mainnet (eip155:42220)
 * and Celo Sepolia (eip155:11142220).
 *
 * Includes explicit separation between canonical ERC-20 tokens and Celo
 * fee-currency adapters to avoid quoting/signing against wrong-decimal wrappers.
 */

export type SupportedNetwork = "celo" | "celo-sepolia";

export interface CeloAssetSpec {
  readonly symbol: string;
  readonly address: Address;
  readonly decimals: number;
  readonly eip712Name: string;
  readonly eip712Version: string;
  readonly x402TransferMethod: "eip3009" | "permit2";
  readonly facilitatorGasSponsored: boolean;
  readonly corridorTicker?: string;
}

export const PERMIT2_ADDRESS: Address = "0x000000000022D473030F116dDEE9F6B43aC78BA3";

export const TEXTILE_CELO_CONTRACTS = {
  chainId: 42220,
  limitOrderReactor: "0xa9AA0a64769cBed4d3B1Ceb4Df01CdE915C235b3" as Address,
  feeController: "0x356f4FBe18893997D2F893AE8860eD6060b4521d" as Address,
  operatorVaultFactory: "0x88104decA449C797632AfdcA77A3140b24cD844A" as Address,
  vaultOrderExecutor: "0x01b006d5c687bde182aa36F542f1f014144742e2" as Address,
  permit2: PERMIT2_ADDRESS,
} as const;

export const ERC8004_DEPLOYMENTS = {
  celo: {
    chainId: 42220,
    caip2: "eip155:42220",
    identityRegistry: "0x8004A169FB4a3325136EB29fA0ceB6D2e539a432" as Address,
    reputationRegistry: "0x8004BAa17C55a88189AE136b182e5fdA19dE9b63" as Address,
  },
  "celo-sepolia": {
    chainId: 11142220,
    caip2: "eip155:11142220",
    identityRegistry: "0x8004A818BFB912233c491871b3d84c89A494BD9e" as Address,
    reputationRegistry: "0x8004B663056A597Dffe9eCcC1965A193B7388713" as Address,
  },
} as const;

/**
 * Celo 18-decimal fee-currency adapters that share `name()`/`symbol()` with
 * canonical 6-decimal tokens. Never pass these as x402 or Textile swap assets.
 */
export const CELO_FEE_CURRENCY_ADAPTERS: ReadonlySet<string> = new Set([
  "0x2f25deb3848c207fc8e0c34035b3ba7fc157602b", // USDC adapter
  "0x0e2a3e05bc9a16f5292a6170456a710cb89c6f72", // USDT 18-dec adapter
  "0x0357ee22278c922e1d36cfe6b899269b161880c4", // USAT 18-dec adapter
]);

export const CELO_MAINNET_ASSETS: Readonly<Record<string, CeloAssetSpec>> = {
  USDC: {
    symbol: "USDC",
    address: "0xcebA9300f2b948710d2653dD7B07f33A8B32118C",
    decimals: 6,
    eip712Name: "USDC",
    eip712Version: "2",
    x402TransferMethod: "eip3009",
    facilitatorGasSponsored: true,
    corridorTicker: "USDC_USDT",
  },
  USDT: {
    symbol: "USDT",
    address: "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e",
    decimals: 6,
    eip712Name: "Tether USD",
    eip712Version: "1",
    x402TransferMethod: "eip3009",
    facilitatorGasSponsored: true,
  },
  USAT: {
    symbol: "USAT",
    address: "0xD2ab3C9A02DBBAB236BfEC45D1d755DF4267F771",
    decimals: 6,
    eip712Name: "Tether America USD",
    eip712Version: "1",
    x402TransferMethod: "eip3009",
    facilitatorGasSponsored: true,
    corridorTicker: "USAT_USDT",
  },
  cNGN: {
    symbol: "cNGN",
    address: "0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f",
    decimals: 6,
    eip712Name: "cNGN",
    eip712Version: "1",
    x402TransferMethod: "permit2",
    facilitatorGasSponsored: false,
    corridorTicker: "USDT_NGN",
  },
  wARS: {
    symbol: "wARS",
    address: "0x0DC4F92879B7670e5f4e4e6e3c801D229129D90D",
    decimals: 18,
    eip712Name: "Peso Argentino",
    eip712Version: "1",
    x402TransferMethod: "permit2",
    facilitatorGasSponsored: true,
    corridorTicker: "USDT_WARS",
  },
  wBRL: {
    symbol: "wBRL",
    address: "0xD76f5Faf6888e24D9F04Bf92a0c8B921FE4390e0",
    decimals: 18,
    eip712Name: "Real Brasileiro",
    eip712Version: "1",
    x402TransferMethod: "permit2",
    facilitatorGasSponsored: true,
    corridorTicker: "USDT_WBRL",
  },
  wMXN: {
    symbol: "wMXN",
    address: "0x337E7456B420bD3481e7FA61fA9850343d610d34",
    decimals: 18,
    eip712Name: "Peso Mexicano",
    eip712Version: "1",
    x402TransferMethod: "permit2",
    facilitatorGasSponsored: true,
    corridorTicker: "USDT_WMXN",
  },
  wCOP: {
    symbol: "wCOP",
    address: "0x8a1D45e102e886510e891d2Ec656a708991e2D76",
    decimals: 18,
    eip712Name: "Peso Colombiano",
    eip712Version: "1",
    x402TransferMethod: "permit2",
    facilitatorGasSponsored: true,
    corridorTicker: "USDT_WCOP",
  },
  IDRX: {
    symbol: "IDRX",
    address: "0x18Bc5bcC660cf2B9cE3cd51a404aFe1a0cBD3C22",
    decimals: 2,
    eip712Name: "IDRX",
    eip712Version: "1",
    x402TransferMethod: "permit2",
    facilitatorGasSponsored: false,
    corridorTicker: "USDT_IDRX",
  },
  CELO: {
    symbol: "CELO",
    address: "0x471EcE3750Da237f93B8E339c536989b8978a438",
    decimals: 18,
    eip712Name: "Celo",
    eip712Version: "1",
    x402TransferMethod: "permit2",
    facilitatorGasSponsored: false,
    corridorTicker: "CELO_USDT",
  },
};

export const CELO_SEPOLIA_ASSETS: Readonly<Record<string, CeloAssetSpec>> = {
  USDC: {
    symbol: "USDC",
    address: "0x01C5C0122039549AD1493B8220cABEdD739BC44E",
    decimals: 6,
    eip712Name: "USDC",
    eip712Version: "2",
    x402TransferMethod: "eip3009",
    facilitatorGasSponsored: true,
  },
};

export function isFeeCurrencyAdapter(address: string): boolean {
  return CELO_FEE_CURRENCY_ADAPTERS.has(address.toLowerCase());
}

export function resolveCeloAsset(symbol: string, network: SupportedNetwork = "celo"): CeloAssetSpec {
  const table = network === "celo" ? CELO_MAINNET_ASSETS : CELO_SEPOLIA_ASSETS;
  const entry = Object.values(table).find((a) => a.symbol.toLowerCase() === symbol.toLowerCase());
  if (!entry) {
    throw new Error(`Unsupported asset "${symbol}" on network "${network}"`);
  }
  return entry;
}
