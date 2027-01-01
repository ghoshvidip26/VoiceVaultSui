"use client";
import { ConversationProvider, useConversation } from "@elevenlabs/react";
import { Loader2, Mic, PhoneOff } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { api, type Agent } from "@/lib/api";

function Call({ agent, onClose }: { agent: Agent; onClose: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const conversation = useConversation({ onError: (message) => setError(String(message)) });
  const connected = conversation.status === "connected";

  const start = async () => {
    setError(null);
    setStarting(true);
    try {
      // Ask for the microphone before spending a call from the daily quota.
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());
      const { signedUrl } = await api.startAgentSession(agent.id);
      await conversation.startSession({ signedUrl });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setStarting(false);
    }
  };

  const hangUp = () => {
    if (connected) void conversation.endSession();
    onClose();
  };

  return (
    <Card className="mb-4 border-primary/40">
      <CardContent className="py-4 px-5 space-y-3">
        <p className="font-semibold">{agent.agent_name}</p>
        <p className="text-sm text-muted-foreground" role="status">
          {connected ? (conversation.isSpeaking ? "Speaking…" : "Listening…") : "Not connected"}
        </p>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <div className="flex gap-2">
          {!connected && (
            <Button size="sm" onClick={start} disabled={starting}>
              {starting ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Mic className="h-4 w-4 mr-1" />}
              Start call
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={hangUp}>
            <PhoneOff className="h-4 w-4 mr-1" /> {connected ? "Hang up" : "Close"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

export const AgentCall = (props: { agent: Agent; onClose: () => void }) => (
  <ConversationProvider>
    <Call {...props} />
  </ConversationProvider>
);
