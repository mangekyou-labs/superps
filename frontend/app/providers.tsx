"use client";

import { SolanaProvider } from "@/lib/wallet";

export default function Providers({ children }: { children: React.ReactNode }) {
  return <SolanaProvider>{children}</SolanaProvider>;
}