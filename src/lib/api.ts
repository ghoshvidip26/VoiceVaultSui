import { dAppKit } from "./dapp-kit";
import { loginMessage } from "./loginMessage";

export interface VoiceInfo {
  objectId: string;
  owner: string;
  name: string;
  modelUri: string;
  rights: string;
  priceMist: string;
  price: number;
  description: string;
  previewUrl: string;
}

export interface LibraryVoice extends VoiceInfo {
  access: "owner" | "license" | "pass";
  usesRemaining: number | null;
}

export interface Agent {
  id: string;
  status: "live" | "paused";
  agent_name: string;
  llm_provider: string;
  price_per_call: number;
  voice_name: string;
  calls_count: number;
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function request(path: string, init: RequestInit = {}): Promise<Response> {
  const response = await fetch(path, init);
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    // Vercel's own errors (413, 504) are not JSON.
    throw new ApiError(response.status, body.error || `Request failed (${response.status})`);
  }
  return response;
}

const asJson = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

let signingIn: Promise<void> | null = null;

/** Makes sure the session cookie belongs to the connected wallet, asking for a signature if not. */
export async function ensureSession() {
  const address = dAppKit.stores.$connection.get().account?.address;
  if (!address) throw new Error("Connect your wallet first");
  signingIn ??= (async () => {
    const current = (await (await request("/api/auth/session")).json()) as { address: string | null };
    if (current.address === address) return;
    const issuedAt = new Date().toISOString();
    const message = new TextEncoder().encode(loginMessage(window.location.host, address, issuedAt));
    const { signature } = await dAppKit.signPersonalMessage({ message });
    await request("/api/auth/session", asJson("POST", { address, issuedAt, signature }));
  })().finally(() => {
    signingIn = null;
  });
  return signingIn;
}

async function authed(path: string, init?: RequestInit) {
  await ensureSession();
  return request(path, init);
}

const get = async <T>(response: Promise<Response>) => (await (await response).json()) as T;

export const api = {
  voices: async (owner?: string) =>
    (await get<{ voices: VoiceInfo[] }>(request(`/api/voices${owner ? `?owner=${owner}` : ""}`))).voices,

  publishVoice: (audio: Blob, name: string, description: string) => {
    const form = new FormData();
    form.append("audio", audio, "reference.wav");
    form.append("name", name);
    form.append("description", description);
    return get<{ uri: string }>(authed("/api/voices", { method: "POST", body: form }));
  },

  deleteVoice: async (uri: string) => void (await authed("/api/voices", asJson("DELETE", { uri }))),

  library: async () => (await get<{ voices: LibraryVoice[] }>(authed("/api/library"))).voices,

  generate: async (voiceObjectId: string, text: string) =>
    (await authed("/api/tts/generate", asJson("POST", { voiceObjectId, text }))).blob(),

  clone: async (audio: Blob, text: string) => {
    const form = new FormData();
    form.append("audio", audio, "reference.wav");
    form.append("text", text);
    return (await authed("/api/tts/clone", { method: "POST", body: form })).blob();
  },

  redeem: async (kind: "purchases" | "passes", voiceObjectId: string, txDigest: string) =>
    void (await authed(`/api/${kind}`, asJson("POST", { voiceObjectId, txDigest }))),

  agents: async () => (await get<{ agents: Agent[] }>(authed("/api/agents"))).agents,

  createAgent: async (input: {
    voiceObjectId: string;
    agentName: string;
    templateId: string;
    systemPrompt: string;
    llm: string;
    pricePerCall: number;
  }) => (await get<{ agent: Agent }>(authed("/api/agents", asJson("POST", input)))).agent,

  setAgentStatus: async (id: string, status: Agent["status"]) =>
    void (await authed(`/api/agents/${id}`, asJson("PATCH", { status }))),

  deleteAgent: async (id: string) => void (await authed(`/api/agents/${id}`, { method: "DELETE" })),

  startAgentSession: (id: string) =>
    get<{ signedUrl: string }>(authed(`/api/agents/${id}/session`, { method: "POST" })),
};
