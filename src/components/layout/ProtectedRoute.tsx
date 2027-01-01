"use client";
import { Lock } from "lucide-react";
import type { ReactNode } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Navbar } from "@/components/layout/Navbar";
import { WalletConnectButton } from "@/components/wallet/WalletConnectButton";
import { useWallet } from "@/hooks/useWallet";

export const ProtectedRoute = ({ children }: { children: ReactNode }) => {
  const { isConnected } = useWallet();
  if (isConnected) return <>{children}</>;
  return (
    <>
      <Navbar />
      <div className="container flex items-center justify-center min-h-screen pt-24">
        <Card className="w-full max-w-md border-white/10 bg-black/40 backdrop-blur-xl">
          <CardHeader className="text-center">
            <div className="flex justify-center mb-4">
              <div className="p-3 rounded-full bg-primary/10">
                <Lock className="w-8 h-8 text-primary" />
              </div>
            </div>
            <CardTitle className="text-2xl font-bold text-white">Wallet Connection Required</CardTitle>
            <CardDescription className="text-gray-400">Please connect your wallet to access this page.</CardDescription>
          </CardHeader>
          <CardContent className="flex justify-center">
            <WalletConnectButton />
          </CardContent>
        </Card>
      </div>
    </>
  );
};
