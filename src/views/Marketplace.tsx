"use client";
import { useState } from "react";
import { ProtectedRoute } from "@/components/layout/ProtectedRoute";
import { Navbar } from "@/components/layout/Navbar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Search, RefreshCw } from "lucide-react";
import { VoiceMarketplaceCard } from "@/components/voice/VoiceMarketplaceCard";
import { toast } from "sonner";
import { useQuery } from "@tanstack/react-query";
import { useVoices, useWallet } from "@/hooks/useWallet";
import { api, ensureSession } from "@/lib/api";
import { retryPendingPayments } from "@/lib/redeem";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { InfoIcon } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";

const Content = () => {
  const { address } = useWallet();
  const [searchQuery, setSearchQuery] = useState("");
  const { data: voices = [], isLoading, error, refetch } = useVoices();
  // Loading purchases needs a signature, so it starts on request.
  const [showPurchases, setShowPurchases] = useState(false);
  const library = useQuery({
    queryKey: ["library", address],
    enabled: showPurchases,
    queryFn: async () => {
      await ensureSession();
      await retryPendingPayments(address!);
      return api.library();
    },
  });

  return (
    <>
      <div className="min-h-screen bg-background">
        <Navbar />
        <main className="pt-32 pb-16">
          <div className="container mx-auto px-4">
            {/* Header */}
            <div className="max-w-2xl mb-8">
              <h1 className="font-display text-4xl md:text-5xl font-bold mb-4">
                Voice <span className="gradient-text">Marketplace</span>
              </h1>
              <p className="text-lg text-muted-foreground">
                Discover unique AI voice models registered on Sui blockchain. License instantly, pay per use.
              </p>
              <div className="flex items-center gap-2 mt-2">
                <p className="text-sm text-muted-foreground">
                  Showing <strong>{voices.length}</strong> voice{voices.length !== 1 ? 's' : ''} registered on-chain
                </p>
                {voices.length > 0 && (
                  <span className="text-xs text-muted-foreground">
                    • All voices verified on Sui blockchain
                  </span>
                )}
              </div>
            </div>



            {!library.data && (
              <Button variant="outline" className="mb-4" onClick={() => setShowPurchases(true)} disabled={library.isFetching}>
                Show what I already own
              </Button>
            )}
            {library.error && <p className="mb-4 text-sm text-destructive">{library.error.message}</p>}

            {/* Search and Filters */}
            <div className="flex flex-col md:flex-row gap-4 mb-8">
              <div className="relative flex-1">
                <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-muted-foreground" />
                <Input
                  placeholder="Search voices by name or creator address..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="pl-12 h-12 bg-card border-border"
                />
              </div>
              <Button
                variant="outline"
                className="h-12"
                onClick={() => {
                  refetch();
                  toast.info("Refreshing voices from Sui blockchain...");
                }}
                disabled={isLoading}
              >
                <RefreshCw className={`h-5 w-5 mr-2 ${isLoading ? 'animate-spin' : ''}`} />
                Refresh
              </Button>
            </div>

            {error && (
              <Alert className="mb-8">
                <InfoIcon className="h-4 w-4" />
                <AlertDescription>{error.message}</AlertDescription>
              </Alert>
            )}

            {/* Voice Grid */}
            {isLoading ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {[1, 2, 3].map((i) => (
                  <Skeleton key={i} className="h-64 w-full" />
                ))}
              </div>
            ) : voices.length === 0 ? (
              <Alert>
                <InfoIcon className="h-4 w-4" />
                <AlertDescription>
                  <strong>No voices registered on-chain yet.</strong>
                  <br />
                  <span className="text-sm mt-2 block">
                    Be the first to register your voice on Sui blockchain!
                  </span>
                  <span className="text-xs text-muted-foreground mt-2 block">
                    Go to the Upload page to register your voice on-chain and make it available in the marketplace.
                  </span>
                </AlertDescription>
              </Alert>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {voices
                  .filter((voice) =>
                    searchQuery
                      ? voice.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
                        voice.owner.toLowerCase().includes(searchQuery.toLowerCase())
                      : true
                  )
                  .map((voice) => (
                    <VoiceMarketplaceCard
                      key={voice.objectId}
                      voice={voice}
                      owned={library.data?.find((v) => v.objectId === voice.objectId && v.access !== "pass")?.access}
                      onPurchased={() => setShowPurchases(true)}
                    />
                  ))}
              </div>
            )}
          </div>
        </main>
      </div>
    </>
  );
};

export default function Marketplace() {
  return (
    <ProtectedRoute>
      <Content />
    </ProtectedRoute>
  );
}
