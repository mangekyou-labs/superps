"use client";

import { useEvmWallet } from "@/lib/use-uniperp";

export function EvmWalletButton() {
  const { address, connect, disconnect, connecting } = useEvmWallet();

  if (address) {
    return (
      <button
        type="button"
        onClick={disconnect}
        style={{
          padding: "0 12px",
          minHeight: "40px",
          borderRadius: "10px",
          border: "1px solid rgba(138,165,185,0.14)",
          background: "rgba(255,255,255,0.03)",
          color: "rgba(237,246,251,0.7)",
          fontSize: "0.78rem",
          fontFamily: '"IBM Plex Mono", monospace',
          cursor: "pointer",
        }}
      >
        {address.slice(0, 6)}...{address.slice(-4)}
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={connect}
      disabled={connecting}
      style={{
        padding: "0 14px",
        minHeight: "40px",
        borderRadius: "10px",
        border: "1px solid rgba(125,226,192,0.34)",
        background: "linear-gradient(180deg, rgba(125,226,192,0.15), rgba(125,226,192,0.06))",
        color: "rgba(237,246,251,0.95)",
        fontSize: "0.8rem",
        fontWeight: 600,
        cursor: connecting ? "wait" : "pointer",
        opacity: connecting ? 0.6 : 1,
      }}
    >
      {connecting ? "Connecting..." : "Connect EVM"}
    </button>
  );
}