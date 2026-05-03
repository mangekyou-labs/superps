"use client";

import { useState, useEffect, useCallback } from "react";
import { publicClient } from "./evm";
import {
  UNIIPERP_ADDRESSES,
  POSITION_MANAGER_ABI,
  MARGIN_ACCOUNT_ABI,
} from "./evm-config";

export interface UniPerpPosition {
  positionId: number;
  owner: string;
  size: bigint;
  margin: bigint;
  entryPrice: bigint;
  unrealizedPnl: bigint;
  sizeFormatted: string;
  marginFormatted: string;
  pnlFormatted: string;
  leverage: string;
}

function formatUsdc(value: bigint, decimals: number = 6): string {
  return (Number(value) / 10 ** decimals).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatSize(value: bigint, entryPrice: bigint): string {
  if (entryPrice === 0n) return "—";
  const notional = Number(value) * Number(entryPrice) / 1e18;
  return `$${notional.toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
}

export function useUniPerpPositions(address?: string) {
  const [positions, setPositions] = useState<UniPerpPosition[]>([]);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    if (!address) {
      setPositions([]);
      return;
    }
    setLoading(true);
    try {
      const addr = address as `0x${string}`;
      const idBytes = await publicClient.readContract({
        address: UNIIPERP_ADDRESSES.PositionManager,
        abi: POSITION_MANAGER_ABI,
        functionName: "positionsOfOwner",
        args: [addr],
      });

      const ids = idBytes as bigint[];
      const results: UniPerpPosition[] = [];

      for (const id of ids) {
        const pos = await publicClient.readContract({
          address: UNIIPERP_ADDRESSES.PositionManager,
          abi: POSITION_MANAGER_ABI,
          functionName: "positions",
          args: [id],
        });
        const [owner, size, margin, entryPrice, unrealizedPnl] = pos as [string, bigint, bigint, bigint, bigint];
        const lev = entryPrice > 0n && margin > 0n
          ? `${(Number(size) * Number(entryPrice) / 1e18 / (Number(margin) / 1e6)).toFixed(1)}x`
          : "—";
        results.push({
          positionId: Number(id),
          owner,
          size,
          margin,
          entryPrice,
          unrealizedPnl,
          sizeFormatted: formatSize(size, entryPrice),
          marginFormatted: `$${formatUsdc(margin)}`,
          pnlFormatted: unrealizedPnl >= 0
            ? `+$${formatUsdc(unrealizedPnl)}`
            : `-$${formatUsdc(-unrealizedPnl)}`,
          leverage: lev,
        });
      }
      setPositions(results);
    } catch (e) {
      console.error("Failed to load uniiPERP positions", e);
      setPositions([]);
    } finally {
      setLoading(false);
    }
  }, [address]);

  useEffect(() => { load(); }, [load]);

  return { positions, loading, refetch: load };
}

export function useUniPerpCollateral(address?: string) {
  const [freeCollateral, setFreeCollateral] = useState<string>("—");
  const [totalCollateral, setTotalCollateral] = useState<string>("—");
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    if (!address) {
      setFreeCollateral("—");
      setTotalCollateral("—");
      return;
    }
    setLoading(true);
    try {
      const addr = address as `0x${string}`;
      const [free, total] = await Promise.all([
        publicClient.readContract({
          address: UNIIPERP_ADDRESSES.MarginAccount,
          abi: MARGIN_ACCOUNT_ABI,
          functionName: "freeCollateral",
          args: [addr],
        }),
        publicClient.readContract({
          address: UNIIPERP_ADDRESSES.MarginAccount,
          abi: MARGIN_ACCOUNT_ABI,
          functionName: "totalCollateral",
          args: [addr],
        }),
      ]);
      setFreeCollateral(`$${formatUsdc(free as bigint)}`);
      setTotalCollateral(`$${formatUsdc(total as bigint)}`);
    } catch (e) {
      console.error("Failed to load collateral", e);
    } finally {
      setLoading(false);
    }
  }, [address]);

  useEffect(() => { load(); }, [load]);

  return { freeCollateral, totalCollateral, loading, refetch: load };
}

// Detect EVM wallet from window.ethereum
export function useEvmWallet() {
  const [address, setAddress] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);

  const connect = useCallback(async () => {
    const eth = (window as any).ethereum;
    if (!eth) {
      alert("No EVM wallet detected. Install MetaMask or Coinbase Wallet.");
      return;
    }
    setConnecting(true);
    try {
      const accounts = await eth.request({ method: "eth_requestAccounts" });
      setAddress(accounts[0] ?? null);
    } catch (e) {
      console.error("EVM wallet connect failed", e);
    } finally {
      setConnecting(false);
    }
  }, []);

  const disconnect = useCallback(() => setAddress(null), []);

  useEffect(() => {
    const eth = (window as any).ethereum;
    if (!eth) return;
    eth.request({ method: "eth_accounts" }).then((accounts: string[]) => {
      if (accounts[0]) setAddress(accounts[0]);
    });
    const handle = (accounts: string[]) => setAddress(accounts[0] ?? null);
    eth.on("accountsChanged", handle);
    return () => eth.removeListener("accountsChanged", handle);
  }, []);

  return { address, connect, disconnect, connecting };
}