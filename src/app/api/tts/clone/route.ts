import { z } from "zod";
import { MAX_TTS_CHARS } from "@/lib/config";
import { requireUser } from "@/server/auth";
import * as eleven from "@/server/elevenlabs";
import { spend } from "@/server/db";
import { HttpError, route } from "@/server/http";
import { readWav } from "@/server/voices";

export const maxDuration = 300;

export const POST = route(async (req) => {
  const user = requireUser(req);
  const form = await req.formData();
  const text = z.string().trim().min(1).max(MAX_TTS_CHARS).parse(form.get("text"));
  const wav = await readWav(form.get("audio"));
  // Free to callers, so it has its own small budget and cannot use up what paying users share.
  if (!(await spend(`clone:${user}`, 1, Number(process.env.CLONE_DAILY_LIMIT || 5)))) {
    throw new HttpError(429, "Daily cloning limit reached");
  }
  if (!(await spend("clone:all", 1, Number(process.env.CLONE_GLOBAL_DAILY_LIMIT || 50)))) {
    throw new HttpError(429, "Service is at capacity today");
  }
  // Temporary voice: deleted right away so it does not hold an ElevenLabs slot.
  const voiceId = await eleven.cloneVoice(`preview-${user.slice(0, 10)}`, wav);
  try {
    return new Response(await eleven.textToSpeech(voiceId, text), { headers: { "content-type": "audio/mpeg" } });
  } finally {
    await eleven.deleteVoice(voiceId).catch((error) => console.error("Could not delete temporary voice", error));
  }
});
