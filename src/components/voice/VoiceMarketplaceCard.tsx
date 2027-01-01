"use client";
import Link from "next/link";
import { useState } from "react";
import { Coins, Loader2, Play, ShoppingCart } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PayPerUseButton } from "@/components/x402/PayPerUseButton";
import { useWallet } from "@/hooks/useWallet";
import { api, ensureSession, type VoiceInfo } from "@/lib/api";
import { mistToSui, splitPayment } from "@/lib/config";
import { buyLicenseTx, execute } from "@/lib/contractCalls";
import { redeemPayment, savePayment, settlePayments } from "@/lib/redeem";

export const formatAddress = (address: string) => `${address.slice(0, 6)}...${address.slice(-4)}`;

interface Props {
  voice: VoiceInfo;
  owned?: "owner" | "license" | "pass";
  onPurchased: () => void;
}

export function VoiceMarketplaceCard({ voice, owned, onPurchased }: Props) {
  const { address } = useWallet();
  const [confirming, setConfirming] = useState(false);
  const [isPaying, setIsPaying] = useState(false);
  const [bought, setBought] = useState(false);
  const isOwn = address === voice.owner;
  const available = isOwn || bought || !!owned;
  const parts = splitPayment(BigInt(voice.priceMist));

  const purchase = async () => {
    setConfirming(false);
    setIsPaying(true);
    try {
      // Sign in before paying, so a declined signature never strands a payment.
      await ensureSession();
      await settlePayments(address!, voice.objectId, "purchases");
      // The payment just settled may already have bought this voice.
      if (!(await api.library()).some((v) => v.objectId === voice.objectId && v.access === "license")) {
        const payment = (txDigest: string) => ({ kind: "purchases" as const, voiceObjectId: voice.objectId, txDigest, buyer: address! });
        const tx = await buyLicenseTx(voice.objectId, voice.owner, voice.priceMist);
        const txDigest = await execute(tx, (digest) => savePayment(payment(digest)));
        await redeemPayment(payment(txDigest));
      }
      setBought(true);
      onPurchased();
      toast.success("Voice purchased!", { description: "Use it on the Create Voice page." });
    } catch (err) {
      toast.error("Purchase failed", { description: (err as Error).message });
    } finally {
      setIsPaying(false);
    }
  };

  return (
    <>
      <Card className="hover:shadow-lg transition-shadow" data-testid="voice-card">
        <CardHeader>
          <CardTitle className="flex items-center justify-between gap-2">
            <span>{voice.name}</span>
            <div className="flex items-center gap-2">
              {available && <Badge className="text-xs bg-green-600">{isOwn ? "Yours" : "Purchased"}</Badge>}
              <Badge variant="secondary">{voice.price.toFixed(4)} SUI</Badge>
            </div>
          </CardTitle>
          <CardDescription>{voice.description || `by ${formatAddress(voice.owner)}`}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="space-y-2">
            <span className="text-xs text-muted-foreground">Preview:</span>
            <audio src={voice.previewUrl} controls className="w-full h-8" preload="none" />
          </div>
          <div className="text-sm space-y-1">
            <div>
              <span className="text-muted-foreground">Rights:</span> <span className="font-medium">{voice.rights}</span>
            </div>
            <div>
              <span className="text-muted-foreground">Creator:</span>{" "}
              <span className="font-mono text-xs">{formatAddress(voice.owner)}</span>
            </div>
          </div>
        </CardContent>
        <CardFooter className="flex flex-col gap-2">
          {available ? (
            <Button asChild variant="outline" className="w-full">
              <Link href="/upload">
                <Play className="mr-2 h-4 w-4" />
                Use in Create Voice
              </Link>
            </Button>
          ) : (
            <div className="flex w-full gap-2">
              <PayPerUseButton voice={voice} onUpgradeToBuy={() => setConfirming(true)} />
              <Button onClick={() => setConfirming(true)} disabled={isPaying} className="flex-1">
                {isPaying ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ShoppingCart className="mr-2 h-4 w-4" />}
                {isPaying ? "Processing..." : "Buy Voice"}
              </Button>
            </div>
          )}
        </CardFooter>
      </Card>

      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Confirm Payment</DialogTitle>
            <DialogDescription>Review the payment breakdown before proceeding</DialogDescription>
          </DialogHeader>
          <dl className="space-y-2 py-4 text-sm">
            {[
              ["Total Amount", BigInt(voice.priceMist)],
              ["Platform Fee (2.5%)", parts.platformFee],
              ["Royalty (10%)", parts.royalty],
              ["Creator Receives", parts.creator],
            ].map(([label, mist]) => (
              <div key={String(label)} className="flex justify-between">
                <dt className="text-muted-foreground">{String(label)}</dt>
                <dd>{mistToSui(mist as bigint).toFixed(4)} SUI</dd>
              </div>
            ))}
          </dl>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button onClick={purchase} disabled={isPaying}>
              <Coins className="mr-2 h-4 w-4" />
              Confirm Payment
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
