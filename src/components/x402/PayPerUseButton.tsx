"use client";
import { useEffect, useState } from "react";
import { AlertCircle, Loader2, ShoppingCart, Volume2, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useWallet } from "@/hooks/useWallet";
import { api, ApiError, ensureSession, type VoiceInfo } from "@/lib/api";
import { MAX_TTS_CHARS, mistToSui, X402_PRICE_MIST, X402_USES } from "@/lib/config";
import { execute, transferTx } from "@/lib/contractCalls";
import { redeemPayment, savePayment, settlePayments } from "@/lib/redeem";

export function PayPerUseButton({ voice, onUpgradeToBuy }: { voice: VoiceInfo; onUpgradeToBuy: () => void }) {
  const { address } = useWallet();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState<"paying" | "generating" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const price = mistToSui(X402_PRICE_MIST);

  useEffect(() => () => void (audioUrl && URL.revokeObjectURL(audioUrl)), [audioUrl]);

  const generate = async () => {
    setError(null);
    try {
      setBusy("generating");
      await ensureSession();
      await settlePayments(address!, voice.objectId, "passes");
      try {
        setAudioUrl(URL.createObjectURL(await api.generate(voice.objectId, text.trim())));
        return;
      } catch (err) {
        // The server is the authority on whether a pass is left; pay only when it says so.
        if (!(err instanceof ApiError && err.status === 402)) throw err;
      }
      setBusy("paying");
      const payment = (txDigest: string) => ({ kind: "passes" as const, voiceObjectId: voice.objectId, txDigest, buyer: address! });
      const txDigest = await execute(transferTx(voice.owner, X402_PRICE_MIST), (digest) => savePayment(payment(digest)));
      await redeemPayment(payment(txDigest));
      setBusy("generating");
      setAudioUrl(URL.createObjectURL(await api.generate(voice.objectId, text.trim())));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className="border-primary/40 text-primary hover:bg-primary/10 gap-1.5 h-10"
        onClick={() => setOpen(true)}
      >
        <Zap className="h-3.5 w-3.5" />
        Try · {price} SUI
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Pay-Per-Use · {voice.name}</DialogTitle>
            <DialogDescription>
              {price} SUI buys {X402_USES} generations, valid for 24 hours. You are only asked to pay when you have none left.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 pt-2">
            <Textarea
              placeholder="Enter text to speak…"
              value={text}
              maxLength={MAX_TTS_CHARS}
              onChange={(e) => setText(e.target.value)}
              rows={3}
              className="resize-none"
            />
            {error && (
              <div className="flex items-center gap-2 text-sm text-destructive">
                <AlertCircle className="h-4 w-4 shrink-0" />
                {error}
              </div>
            )}
            {audioUrl && <audio src={audioUrl} controls autoPlay className="w-full h-10" />}
            <Button onClick={generate} disabled={!!busy || !text.trim() || !address} className="w-full">
              {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Volume2 className="mr-2 h-4 w-4" />}
              {busy === "paying" ? "Approving payment…" : busy === "generating" ? "Generating audio…" : "Generate"}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="w-full"
              onClick={() => {
                setOpen(false);
                onUpgradeToBuy();
              }}
            >
              <ShoppingCart className="mr-1 h-3.5 w-3.5" />
              Buy a full license instead
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
