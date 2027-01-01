import { HttpError, requiredEnv } from "./http";

const base = () => (process.env.ELEVENLABS_BASE_URL || "https://api.elevenlabs.io").replace(/\/$/, "");

async function call(path: string, init: RequestInit = {}): Promise<Response> {
  const response = await fetch(`${base()}${path}`, {
    ...init,
    headers: { "xi-api-key": requiredEnv("ELEVENLABS_API_KEY"), ...init.headers },
    signal: AbortSignal.timeout(90_000),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    console.error("ElevenLabs error", path.split("?")[0], response.status, detail.slice(0, 500));
    throw new HttpError(502, `ElevenLabs request failed (${response.status})`);
  }
  return response;
}

const json = (body: unknown, method = "POST"): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

export async function cloneVoice(name: string, wav: Uint8Array): Promise<string> {
  const form = new FormData();
  form.append("name", name.slice(0, 80));
  form.append("files", new Blob([new Uint8Array(wav)], { type: "audio/wav" }), "reference.wav");
  const result = (await (await call("/v1/voices/add", { method: "POST", body: form })).json()) as { voice_id: string };
  return result.voice_id;
}

export async function deleteVoice(voiceId: string) {
  await call(`/v1/voices/${voiceId}`, { method: "DELETE" });
}

export async function textToSpeech(voiceId: string, text: string): Promise<ArrayBuffer> {
  const model_id = process.env.ELEVENLABS_TTS_MODEL || "eleven_multilingual_v2";
  const response = await call(`/v1/text-to-speech/${voiceId}?output_format=mp3_44100_128`, json({ text, model_id }));
  return response.arrayBuffer();
}

export async function createAgent(input: { name: string; prompt: string; llm: string; voiceId: string; greeting: string }) {
  const response = await call(
    "/v1/convai/agents/create",
    json({
      name: input.name,
      conversation_config: {
        conversation: { max_duration_seconds: 300 },
        agent: { first_message: input.greeting, language: "en", prompt: { prompt: input.prompt, llm: input.llm } },
        tts: { voice_id: input.voiceId, model_id: process.env.ELEVENLABS_AGENT_TTS_MODEL || "eleven_flash_v2" },
      },
      // Conversations require a short-lived signed URL that only our server can mint.
      platform_settings: { auth: { enable_auth: true } },
    }),
  );
  return ((await response.json()) as { agent_id: string }).agent_id;
}

export async function deleteAgent(agentId: string) {
  await call(`/v1/convai/agents/${agentId}`, { method: "DELETE" });
}

export async function signedUrl(agentId: string): Promise<string> {
  const response = await call(`/v1/convai/conversation/get-signed-url?agent_id=${encodeURIComponent(agentId)}`);
  return ((await response.json()) as { signed_url: string }).signed_url;
}
