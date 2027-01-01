// Drives the real route handlers against the fake chain, storage and ElevenLabs.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { loginMessage } from "@/lib/loginMessage";
import { encodeWav } from "@/lib/audio";
import { startFakes, type Fakes } from "./fakes";

import * as health from "@/app/api/health/route";
import * as session from "@/app/api/auth/session/route";
import * as voices from "@/app/api/voices/route";
import * as blob from "@/app/api/walrus/blobs/[blobId]/route";
import * as tts from "@/app/api/tts/generate/route";
import * as cloneRoute from "@/app/api/tts/clone/route";
import * as purchases from "@/app/api/purchases/route";
import * as passes from "@/app/api/passes/route";
import * as libraryRoute from "@/app/api/library/route";
import * as agents from "@/app/api/agents/route";
import * as agent from "@/app/api/agents/[id]/route";
import * as agentSession from "@/app/api/agents/[id]/session/route";

const HOST = "app.test";
const PRICE = 100_000_000n;
let fakes: Fakes;

beforeAll(async () => {
  fakes = await startFakes();
  Object.assign(process.env, {
    DATABASE_URL: "pglite:memory",
    SESSION_SECRET: "test-secret-that-is-at-least-32-characters",
    SUI_GRAPHQL_URL: `${fakes.url}/graphql`,
    WALRUS_PUBLISHER_URL: fakes.url,
    WALRUS_AGGREGATOR_URL: fakes.url,
    ELEVENLABS_BASE_URL: fakes.url,
    ELEVENLABS_API_KEY: "test-key",
    TTS_DAILY_CHAR_LIMIT: "2000",
  });
});
afterAll(() => fakes.close());

const wav = () => encodeWav(new Float32Array(22_050).fill(0.1), 22_050);

function request(path: string, cookie = "", body?: unknown, method = body === undefined ? "GET" : "POST") {
  const headers: Record<string, string> = { host: HOST, cookie };
  const isForm = body instanceof FormData;
  if (body !== undefined && !isForm) headers["content-type"] = "application/json";
  return new Request(`http://${HOST}${path}`, { method, headers, body: isForm ? body : body === undefined ? undefined : JSON.stringify(body) });
}
const none = undefined as never;
const params = <T>(value: T) => ({ params: Promise.resolve(value) });
const form = (fields: Record<string, string | Blob>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.append(key, value);
  return data;
};

async function login(keypair = new Ed25519Keypair(), overrides: { host?: string; issuedAt?: string } = {}) {
  const address = keypair.toSuiAddress();
  const issuedAt = overrides.issuedAt ?? new Date().toISOString();
  const { signature } = await keypair.signPersonalMessage(new TextEncoder().encode(loginMessage(overrides.host ?? HOST, address, issuedAt)));
  const response = await session.POST(request("/api/auth/session", "", { address, issuedAt, signature }), none);
  return { address, status: response.status, cookie: response.headers.get("set-cookie")?.split(";")[0] ?? "" };
}

async function creator() {
  const user = await login();
  const published = await voices.POST(request("/api/voices", user.cookie, form({ audio: wav(), name: "Alice", description: "warm" })), none);
  expect(published.status).toBe(200);
  const { uri, previewUrl } = await published.json();
  return { ...user, uri, previewUrl, voiceId: fakes.addVoice(user.address, uri, "Alice", PRICE) };
}

const speak = (cookie: string, voiceObjectId: string, text = "hello") =>
  tts.POST(request("/api/tts/generate", cookie, { voiceObjectId, text }), none);
const redeem = (route: typeof purchases, cookie: string, voiceObjectId: string, txDigest: string) =>
  route.POST(request("/api/redeem", cookie, { voiceObjectId, txDigest }), none);

describe("sign-in", () => {
  it("accepts a fresh signature for this host and rejects the rest", async () => {
    expect((await login()).status).toBe(200);
    expect((await login(undefined, { host: "evil.example" })).status).toBe(401);
    expect((await login(undefined, { issuedAt: new Date(Date.now() - 10 * 60_000).toISOString() })).status).toBe(401);
  });

  it("rejects a tampered cookie and unauthenticated calls", async () => {
    const { cookie } = await login();
    const who = async (c: string) => (await session.GET(request("/api/auth/session", c), none)).json();
    expect((await who(cookie)).address).toMatch(/^0x/);
    const [name, value] = cookie.split("=");
    const forged = Buffer.from(JSON.stringify({ a: "0x1", e: Date.now() + 1e6 })).toString("base64url");
    expect((await who(`${name}=${forged}.${value.split(".")[1]}`)).address).toBeNull();
    for (const response of [
      await speak("", "0x1"),
      await libraryRoute.GET(request("/api/library"), none),
      await agents.GET(request("/api/agents"), none),
      await cloneRoute.POST(request("/api/tts/clone", "", form({ audio: wav(), text: "hi" })), none),
      await voices.DELETE(request("/api/voices", "", { uri: "walrus://x" }, "DELETE"), none),
    ]) expect(response.status).toBe(401);
  });

  it("reports health", async () => {
    expect(await (await health.GET(request("/api/health"), none)).json()).toEqual({ ok: true, configured: { session: true, elevenlabs: true } });
  });
});

describe("voices", () => {
  it("rejects anything that is not a WAV", async () => {
    const { cookie } = await login();
    const response = await voices.POST(request("/api/voices", cookie, form({ audio: new Blob(["x".repeat(100)]), name: "n" })), none);
    expect(response.status).toBe(400);
  });

  it("lists registered voices, but not one that copies another creator's URI", async () => {
    const alice = await creator();
    const thief = await login();
    const stolen = fakes.addVoice(thief.address, alice.uri);
    const { voices: listed } = await (await voices.GET(request("/api/voices"), none)).json();
    expect(listed.map((v: any) => v.objectId)).toContain(alice.voiceId);
    expect(listed.map((v: any) => v.objectId)).not.toContain(stolen);
    expect((await speak(thief.cookie, stolen)).status).toBe(404);
  });

  it("serves only known preview blobs", async () => {
    const alice = await creator();
    const id = decodeURIComponent(alice.previewUrl.split("/").pop());
    const ok = await blob.GET(request(alice.previewUrl), params({ blobId: id }));
    expect(ok.headers.get("content-type")).toBe("audio/wav");
    expect((await blob.GET(request("/x"), params({ blobId: "unknown" }))).status).toBe(404);
  });

  it("only lets the owner delete, after which the voice stops working", async () => {
    const alice = await creator();
    const other = await login();
    const remove = (cookie: string) => voices.DELETE(request("/api/voices", cookie, { uri: alice.uri }, "DELETE"), none);
    expect((await speak(alice.cookie, alice.voiceId)).status).toBe(200);
    expect((await remove(other.cookie)).status).toBe(404);
    expect((await remove(alice.cookie)).status).toBe(200);
    expect((await speak(alice.cookie, alice.voiceId)).status).toBe(404);
  });
});

describe("licenses", () => {
  it("requires a payment that matches sender, creator, price and call", async () => {
    const alice = await creator();
    const bob = await login();
    expect((await speak(bob.cookie, alice.voiceId)).status).toBe(402);
    const bad = [
      fakes.addPayment(bob.address, alice.address, 1n),
      fakes.addPayment(bob.address, bob.address, PRICE),
      fakes.addPayment(alice.address, alice.address, PRICE),
      fakes.addTransfer(bob.address, alice.address, PRICE),
      fakes.addPayment(bob.address, alice.address, PRICE, { status: "FAILURE" }),
    ];
    for (const digest of bad) expect((await redeem(purchases, bob.cookie, alice.voiceId, digest)).status).toBe(402);
    expect((await redeem(purchases, bob.cookie, alice.voiceId, "1".repeat(44))).status).toBe(425);
    expect((await speak(bob.cookie, alice.voiceId)).status).toBe(402);
  });

  it("grants access once per transaction", async () => {
    const alice = await creator();
    const bob = await login();
    const carol = await login();
    const digest = fakes.addPayment(bob.address, alice.address, PRICE);
    expect((await redeem(purchases, bob.cookie, alice.voiceId, digest)).status).toBe(200);
    expect((await redeem(purchases, bob.cookie, alice.voiceId, digest)).status).toBe(200); // client retry
    const audio = await speak(bob.cookie, alice.voiceId, "bought");
    expect(audio.headers.get("content-type")).toBe("audio/mpeg");
    expect(await audio.text()).toBe("ID3bought");

    // The same creator's second voice cannot reuse it.
    const second = fakes.addVoice(alice.address, alice.uri);
    expect((await redeem(purchases, bob.cookie, second, digest)).status).toBe(409);
    expect((await redeem(purchases, carol.cookie, alice.voiceId, digest)).status).toBe(402);

    const { voices: mine } = await (await libraryRoute.GET(request("/api/library", bob.cookie), none)).json();
    expect(mine).toMatchObject([{ objectId: alice.voiceId, access: "license" }]);
  });
});

describe("pay-per-use", () => {
  it("allows exactly the paid uses and refunds failures", async () => {
    const alice = await creator();
    const bob = await login();
    const digest = fakes.addTransfer(bob.address, alice.address, PRICE);
    expect((await redeem(passes, bob.cookie, alice.voiceId, digest)).status).toBe(200);
    expect((await speak(bob.cookie, alice.voiceId)).status).toBe(200);
    fakes.failSpeech = true;
    expect((await speak(bob.cookie, alice.voiceId)).status).toBe(502);
    fakes.failSpeech = false;
    expect((await speak(bob.cookie, alice.voiceId)).status).toBe(200);
    expect((await speak(bob.cookie, alice.voiceId)).status).toBe(402);
    // Redeeming again must not refill the pass.
    await redeem(passes, bob.cookie, alice.voiceId, digest);
    expect((await speak(bob.cookie, alice.voiceId)).status).toBe(402);
  });

  it("does not oversell under concurrency", async () => {
    const alice = await creator();
    const bob = await login();
    await redeem(passes, bob.cookie, alice.voiceId, fakes.addTransfer(bob.address, alice.address, PRICE));
    const statuses = await Promise.all(Array.from({ length: 6 }, () => speak(bob.cookie, alice.voiceId).then((r) => r.status)));
    expect(statuses.filter((s) => s === 200)).toHaveLength(2);
    // Concurrent first use must leave a single cloned voice behind.
    expect(statuses.filter((s) => s === 402)).toHaveLength(4);
  });

  it("rejects old, small or contract-call payments", async () => {
    const alice = await creator();
    const bob = await login();
    for (const digest of [
      fakes.addTransfer(bob.address, alice.address, PRICE, { timestamp: new Date(Date.now() - 8 * 24 * 3600_000).toISOString() }),
      fakes.addTransfer(bob.address, alice.address, PRICE - 1n),
      fakes.addPayment(bob.address, alice.address, PRICE * 2n),
    ]) expect((await redeem(passes, bob.cookie, alice.voiceId, digest)).status).toBe(402);
  });
});

describe("cloning and quotas", () => {
  it("removes the temporary voice, even when speech fails", async () => {
    const user = await login();
    const run = () => cloneRoute.POST(request("/api/tts/clone", user.cookie, form({ audio: wav(), text: "hi" })), none);
    const before = fakes.elevenVoices.size;
    expect((await run()).status).toBe(200);
    fakes.failSpeech = true;
    expect((await run()).status).toBe(502);
    fakes.failSpeech = false;
    expect(fakes.elevenVoices.size).toBe(before);
  });

  it("limits free clones per wallet without touching the paid budget", async () => {
    const user = await login();
    const run = async () => (await cloneRoute.POST(request("/api/tts/clone", user.cookie, form({ audio: wav(), text: "hi" })), none)).status;
    for (let i = 0; i < 5; i++) expect(await run()).toBe(200);
    expect(await run()).toBe(429);
  });

  it("does not charge quota for failed speech", async () => {
    const alice = await creator();
    const long = "a".repeat(900);
    fakes.failSpeech = true;
    for (let i = 0; i < 3; i++) expect((await speak(alice.cookie, alice.voiceId, long)).status).toBe(502);
    fakes.failSpeech = false;
    expect((await speak(alice.cookie, alice.voiceId, long)).status).toBe(200);
  });

  it("enforces the daily character limit", async () => {
    const alice = await creator();
    const long = "a".repeat(900);
    expect((await speak(alice.cookie, alice.voiceId, long)).status).toBe(200);
    expect((await speak(alice.cookie, alice.voiceId, long)).status).toBe(200);
    expect((await speak(alice.cookie, alice.voiceId, long)).status).toBe(429);
    expect((await speak(alice.cookie, alice.voiceId, "a".repeat(1001))).status).toBe(400);
  });
});

describe("agents", () => {
  const input = (voiceObjectId: string) => ({ voiceObjectId, agentName: "Helper", systemPrompt: "Be brief.", llm: "gpt-4o" });

  it("creates, talks, pauses and deletes, for the owner only", async () => {
    const alice = await creator();
    const bob = await login();
    expect((await agents.POST(request("/api/agents", bob.cookie, input(alice.voiceId)), none)).status).toBe(403);

    const created = await agents.POST(request("/api/agents", alice.cookie, input(alice.voiceId)), none);
    expect(created.status).toBe(200);
    const { id } = (await created.json()).agent;
    const remote = [...fakes.agents.values()].at(-1);
    expect(remote.platform_settings.auth.enable_auth).toBe(true);
    expect(fakes.elevenVoices.has(remote.conversation_config.tts.voice_id)).toBe(true);

    const talk = (cookie: string) => agentSession.POST(request("/s", cookie, {}), params({ id }));
    const patch = (cookie: string, status: string) => agent.PATCH(request("/a", cookie, { status }, "PATCH"), params({ id }));
    const remove = (cookie: string) => agent.DELETE(request("/a", cookie, undefined, "DELETE"), params({ id }));
    expect((await talk(bob.cookie)).status).toBe(404);
    expect((await patch(bob.cookie, "paused")).status).toBe(404);
    expect((await remove(bob.cookie)).status).toBe(404);

    expect((await (await talk(alice.cookie)).json()).signedUrl).toContain("/call?agent_id=");
    expect((await patch(alice.cookie, "paused")).status).toBe(200);
    expect((await talk(alice.cookie)).status).toBe(409);
    expect((await remove(alice.cookie)).status).toBe(200);
    expect((await (await agents.GET(request("/api/agents", alice.cookie), none)).json()).agents).toEqual([]);
  });
});
