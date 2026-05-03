// EVM config for uniiPERP on Unichain Sepolia (chain 1301)
// No wagmi — uses raw viem client

export const UNICHAIN_SEPOLIA = {
  id: 1301,
  name: "Unichain Sepolia",
  network: "unichain-sepolia",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: {
    default: { http: ["https://sepolia.unichain.org"] },
    public: { http: ["https://sepolia.unichain.org"] },
  },
  blockExplorers: {
    default: { name: "Unichain Explorer", url: "https://sepolia.uniscan.xyz" },
  },
} as const;

export const UNIIPERP_ADDRESSES = {
  PerpsHook: "0x31F2128164886E6BFd4A791c16412A4Df3F6dac8",
  PositionManager: "0x3DdffBE895f2D6B7fBccF7E3139362Acdb3024D7",
  MarginAccount: "0x24F6bb793c6EaF523696351BBB21e3C5b8686514",
  FundingOracle: "0x6B0aF9eEE25f5E0c6ad59b2a16dEbD393225eec1",
  PerpsRouter: "0x48f20d3AEDFa76d305dAfB51214769C6c5312Bec",
} as const;

export const POSITION_MANAGER_ABI = [
  {
    inputs: [{ name: "account", type: "address" }],
    name: "positionsOfOwner",
    outputs: [{ type: "uint256[]" }],
    stateMutability: "view",
    type: "function",
  },
  {
    inputs: [{ name: "positionId", type: "uint256" }],
    name: "positions",
    outputs: [
      { name: "owner", type: "address" },
      { name: "size", type: "uint256" },
      { name: "margin", type: "uint256" },
      { name: "entryPrice", type: "uint256" },
      { name: "unrealizedPnl", type: "int256" },
    ],
    stateMutability: "view",
    type: "function",
  },
] as const;

export const MARGIN_ACCOUNT_ABI = [
  {
    inputs: [{ name: "account", type: "address" }],
    name: "freeCollateral",
    outputs: [{ type: "uint256" }],
    stateMutability: "view",
    type: "function",
  },
  {
    inputs: [{ name: "account", type: "address" }],
    name: "totalCollateral",
    outputs: [{ type: "uint256" }],
    stateMutability: "view",
    type: "function",
  },
  {
    inputs: [{ name: "account", type: "address" }],
    name: "getTotalBalance",
    outputs: [{ type: "uint256" }],
    stateMutability: "view",
    type: "function",
  },
] as const;

export const PERPS_ROUTER_ABI = [
  {
    inputs: [
      { name: "poolKey", type: "tuple",
        components: [
          { name: "currency0", type: "address" },
          { name: "currency1", type: "address" },
          { name: "fee", type: "uint24" },
          { name: "tickSpacing", type: "int24" },
          { name: "hooks", type: "address" },
        ]
      },
      { name: "isLong", type: "bool" },
      { name: "marginAmount", type: "uint256" },
      { name: "leverage", type: "uint256" },
      { name: "slippageBps", type: "uint256" },
      { name: "deadline", type: "uint256" },
    ],
    name: "openPosition",
    outputs: [{ name: "tokenId", type: "uint256" }],
    stateMutability: "payable",
    type: "function",
  },
  {
    inputs: [
      { name: "tokenId", type: "uint256" },
      { name: "sizeBps", type: "uint256" },
      { name: "slippageBps", type: "uint256" },
      { name: "deadline", type: "uint256" },
    ],
    name: "closePosition",
    outputs: [],
    stateMutability: "payable",
    type: "function",
  },
  {
    inputs: [
      { name: "tokenId", type: "uint256" },
      { name: "amount", type: "uint256" },
      { name: "deadline", type: "uint256" },
    ],
    name: "addMargin",
    outputs: [],
    stateMutability: "payable",
    type: "function",
  },
  {
    inputs: [
      { name: "tokenId", type: "uint256" },
      { name: "amount", type: "uint256" },
      { name: "deadline", type: "uint256" },
    ],
    name: "removeMargin",
    outputs: [],
    stateMutability: "payable",
    type: "function",
  },
] as const;