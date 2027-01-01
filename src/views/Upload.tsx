"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, Loader2, Mic2, Sparkles, Upload as UploadIcon } from "lucide-react";
import { toast } from "sonner";
import { Navbar } from "@/components/layout/Navbar";
import { ProtectedRoute } from "@/components/layout/ProtectedRoute";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { VoiceRegistrationForm } from "@/components/voice/VoiceRegistrationForm";
import { useWallet } from "@/hooks/useWallet";
import { api, ensureSession } from "@/lib/api";
import { toWav } from "@/lib/audio";
import { MAX_TTS_CHARS } from "@/lib/config";
import { retryPendingPayments } from "@/lib/redeem";

/** An object URL that is revoked when replaced. */
function useObjectUrl(blob: Blob | null) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) return setUrl(null);
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [blob]);
  return url;
}

function AudioResult({ blob, name }: { blob: Blob; name: string }) {
  const url = useObjectUrl(blob);
  if (!url) return null;
  return (
    <div className="space-y-3 bg-muted/40 p-4 rounded-xl">
      <audio controls src={url} className="w-full" />
      <Button asChild variant="outline" className="w-full">
        <a href={url} download={`${name}.mp3`}>
          <Download className="h-4 w-4 mr-2" />
          Download Audio
        </a>
      </Button>
    </div>
  );
}

function SampleInput({ id, sample, onSample }: { id: string; sample: File | null; onSample: (file: File) => void }) {
  const [recording, setRecording] = useState(false);
  const recorder = useRef<MediaRecorder | null>(null);
  const preview = useObjectUrl(sample);

  const stop = () => {
    recorder.current?.stop();
    setRecording(false);
  };
  // Release the microphone if the page is left while recording.
  useEffect(() => () => recorder.current?.stream.getTracks().forEach((t) => t.stop()), []);

  const start = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const chunks: Blob[] = [];
      const next = new MediaRecorder(stream);
      next.ondataavailable = (e) => chunks.push(e.data);
      next.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        onSample(new File(chunks, "recording", { type: next.mimeType }));
      };
      next.start();
      recorder.current = next;
      setRecording(true);
    } catch {
      toast.error("Microphone permission denied or recording failed");
    }
  };

  return (
    <div className="border-2 border-dashed rounded-lg p-6 text-center space-y-4">
      <Button onClick={recording ? stop : start} variant={recording ? "destructive" : "default"} className="w-full">
        <Mic2 className="h-5 w-5 mr-2" />
        {recording ? "Stop Recording" : "Start Recording"}
      </Button>
      <div className="text-sm text-muted-foreground">OR</div>
      <input
        id={id}
        type="file"
        accept="audio/*"
        className="hidden"
        onChange={(e) => e.target.files?.[0] && onSample(e.target.files[0])}
      />
      <Button variant="outline" className="w-full" onClick={() => document.getElementById(id)?.click()}>
        <UploadIcon className="h-5 w-5 mr-2" />
        Upload Audio File
      </Button>
      {sample && preview && (
        <div className="space-y-2 pt-2 border-t">
          <p className="text-sm text-primary font-medium">
            ✓ {sample.name} ({(sample.size / 1024).toFixed(1)} KB)
          </p>
          <audio controls src={preview} className="w-full" />
        </div>
      )}
      <p className="text-xs text-muted-foreground">The first 60 seconds are used. One minute of clear speech works best.</p>
    </div>
  );
}

function SpeakWithLibrary() {
  const { address } = useWallet();
  const [requested, setRequested] = useState(false);
  const [voiceId, setVoiceId] = useState("");
  const [text, setText] = useState("");
  const [loading, setLoading] = useState(false);
  const [audio, setAudio] = useState<Blob | null>(null);
  const library = useQuery({
    queryKey: ["library", address],
    enabled: requested,
    queryFn: async () => {
      await ensureSession();
      await retryPendingPayments(address!);
      return api.library();
    },
  });
  const voices = library.data ?? [];
  const selected = voices.find((v) => v.objectId === voiceId) ?? voices[0];

  const generate = async () => {
    setLoading(true);
    try {
      setAudio(await api.generate(selected.objectId, text.trim()));
      void library.refetch();
    } catch (err) {
      toast.error("Generation failed", { description: (err as Error).message });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Text → Speech with Your Voices</CardTitle>
        <CardDescription>Use your registered voice or voices you have bought in the marketplace</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!library.data ? (
          <>
            <Button variant="outline" className="w-full" onClick={() => (requested ? library.refetch() : setRequested(true))} disabled={library.isFetching}>
              {library.isFetching && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Load my voices
            </Button>
            {library.error && <p className="text-sm text-destructive">{library.error.message}</p>}
          </>
        ) : !selected ? (
          <div className="p-6 border-2 border-dashed rounded-lg text-center space-y-4">
            <p className="text-sm text-muted-foreground">No voices yet. Register your own below, or buy one.</p>
            <Button asChild variant="outline">
              <Link href="/marketplace">Go to Marketplace</Link>
            </Button>
          </div>
        ) : (
          <>
            <div className="space-y-2">
              <Label htmlFor="voice">Select Voice</Label>
              <Select value={selected.objectId} onValueChange={setVoiceId}>
                <SelectTrigger id="voice">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {voices.map((v) => (
                    <SelectItem key={v.objectId} value={v.objectId}>
                      {v.name}
                      {v.access === "owner" ? " (yours)" : v.access === "pass" ? ` (${v.usesRemaining} uses left)` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="tts-text">Enter Text</Label>
              <Textarea id="tts-text" value={text} maxLength={MAX_TTS_CHARS} onChange={(e) => setText(e.target.value)} placeholder="Type the text you want to generate as speech..." className="min-h-[100px]" />
            </div>
            <Button onClick={generate} disabled={loading || !text.trim()} className="w-full">
              {loading ? <Loader2 className="h-5 w-5 mr-2 animate-spin" /> : <Sparkles className="h-5 w-5 mr-2" />}
              {loading ? "Generating..." : "Generate Speech"}
            </Button>
            {audio && <AudioResult blob={audio} name="voicevault-speech" />}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function QuickClone() {
  const [sample, setSample] = useState<File | null>(null);
  const [text, setText] = useState("");
  const [loading, setLoading] = useState(false);
  const [audio, setAudio] = useState<Blob | null>(null);

  const clone = async () => {
    setLoading(true);
    try {
      setAudio(await api.clone(await toWav(sample!), text.trim()));
      toast.success("Done! Your voice is speaking the text you wrote.");
    } catch (err) {
      toast.error("Voice cloning failed", { description: (err as Error).message });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>🎤 Clone Your Voice</CardTitle>
        <CardDescription>Record or upload a sample, enter text, and hear it spoken in that voice.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <SampleInput id="clone-audio" sample={sample} onSample={setSample} />
        <div className="space-y-2">
          <Label htmlFor="clone-text">Text to Speak</Label>
          <Textarea id="clone-text" value={text} maxLength={MAX_TTS_CHARS} onChange={(e) => setText(e.target.value)} placeholder="Enter the text you want your cloned voice to speak..." className="min-h-[100px]" />
        </div>
        <Button onClick={clone} disabled={loading || !sample || !text.trim()} className="w-full">
          {loading ? <Loader2 className="h-5 w-5 mr-2 animate-spin" /> : <Sparkles className="h-5 w-5 mr-2" />}
          {loading ? "Cloning Voice..." : "Clone Voice"}
        </Button>
        {audio && <AudioResult blob={audio} name="cloned-voice" />}
      </CardContent>
    </Card>
  );
}

function PublishVoice() {
  const [sample, setSample] = useState<File | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [loading, setLoading] = useState(false);
  const [published, setPublished] = useState({ name: "", uri: "" });

  const publish = async () => {
    setLoading(true);
    try {
      const { uri } = await api.publishVoice(await toWav(sample!), name.trim(), description.trim());
      setPublished({ name: name.trim(), uri });
      toast.success("Voice uploaded to Walrus");
    } catch (err) {
      toast.error("Upload failed", { description: (err as Error).message });
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Step 1: Upload Your Voice</CardTitle>
          <CardDescription>
            Your sample is stored on Walrus, where anyone who has its link can download it. Only upload a voice you have the right to use.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <SampleInput id="publish-audio" sample={sample} onSample={setSample} />
          <div className="space-y-2">
            <Label htmlFor="voice-name">Voice Name</Label>
            <Input id="voice-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="e.g., My Professional Voice" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="voice-description">Voice Description (Optional)</Label>
            <Textarea id="voice-description" value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} placeholder="Describe your voice..." />
          </div>
          <Button onClick={publish} disabled={loading || !sample || !name.trim()} className="w-full">
            {loading ? <Loader2 className="h-5 w-5 mr-2 animate-spin" /> : <UploadIcon className="h-5 w-5 mr-2" />}
            {loading ? "Uploading..." : "Upload to Walrus"}
          </Button>
          {published.uri && <p className="text-xs break-all text-primary">✓ Walrus URI: {published.uri}</p>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Step 2: Register on Sui</CardTitle>
          <CardDescription>
            {published.uri ? "The model URI has been filled in below." : "Complete step 1 to get a Walrus URI."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <VoiceRegistrationForm autoName={published.name} autoModelUri={published.uri} />
        </CardContent>
      </Card>
    </>
  );
}

export default function Upload() {
  return (
    <ProtectedRoute>
      <div className="min-h-screen bg-background">
        <Navbar />
        <main className="pt-32 pb-16">
          <div className="container max-w-5xl mx-auto px-4 space-y-16">
            <SpeakWithLibrary />
            <QuickClone />
            <PublishVoice />
          </div>
        </main>
      </div>
    </ProtectedRoute>
  );
}
