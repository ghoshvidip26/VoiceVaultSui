import { z } from "zod";
import { MAX_TTS_CHARS } from "@/lib/config";
import { requireUser } from "@/server/auth";
import { jsonBody, route } from "@/server/http";
import { speak } from "@/server/voices";

export const maxDuration = 300;

const input = z.object({ voiceObjectId: z.string().min(1), text: z.string().trim().min(1).max(MAX_TTS_CHARS) });

export const POST = route(async (req) => {
  const user = requireUser(req);
  const { voiceObjectId, text } = input.parse(await jsonBody(req));
  return new Response(await speak(user, voiceObjectId, text), { headers: { "content-type": "audio/mpeg" } });
});
