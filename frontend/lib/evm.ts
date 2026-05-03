// EVM client setup — raw viem, no wagmi
import { createPublicClient, createWalletClient, custom, http } from "viem";
import { UNICHAIN_SEPOLIA } from "./evm-config";

export { UNICHAIN_SEPOLIA };

export const publicClient = createPublicClient({
  chain: UNICHAIN_SEPOLIA,
  transport: http("https://sepolia.unichain.org"),
});

export async function getWalletClient() {
  if (typeof window === "undefined" || !(window as any).ethereum) return null;
  return createWalletClient({
    chain: UNICHAIN_SEPOLIA,
    transport: custom((window as any).ethereum),
  });
}