"use client";
import { useCurrentAccount } from "@mysten/dapp-kit-react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { dAppKit } from "@/lib/dapp-kit";
import { mistToSui } from "@/lib/config";

export function useWallet() {
  const account = useCurrentAccount();
  return { address: account?.address ?? null, isConnected: !!account };
}

export function useBalance(address: string | null) {
  return useQuery({
    queryKey: ["balance", address],
    enabled: !!address,
    queryFn: async () => mistToSui((await dAppKit.getClient().core.getBalance({ owner: address! })).balance.balance),
  }).data;
}

export function useVoices(owner?: string | null) {
  return useQuery({
    queryKey: ["voices", owner ?? "all"],
    enabled: owner !== null,
    queryFn: () => api.voices(owner ?? undefined),
  });
}
