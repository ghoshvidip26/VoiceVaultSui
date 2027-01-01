import { createHash } from "node:crypto";
import { MAX_AUDIO_BYTES, splitPayment, PACKAGE_ID, PLATFORM_ADDRESS, X402_PRICE_MIST, X402_USES, mistToSui } from "@/lib/config";
import { normalizeSuiAddress } from "@mysten/sui/utils";
import { db, refund, spend } from "./db";
import { getTransaction, getVoice, listVoices, type Voice } from "./chain";
import * as eleven from "./elevenlabs";
import { storeBlob, readBlob } from "./walrus";
import { HttpError } from "./http";

const URI = "walrus://";
const PASS_HOURS = 24;
// Long enough for a buyer to come back to an interrupted purchase; a digest is only ever accepted once.
const PASS_MAX_AGE_MS = 7 * 24 * 3600_000;
const MAX_CLONES_PER_OWNER = 3;

interface Bundle {
  manifest_blob_id: string;
  owner: string;
  name: string;
  description: string;
  audio_blob_id: string;
  eleven_voice_id: string | null;
}

export async function readWav(file: FormDataEntryValue | null): Promise<Uint8Array> {
  if (!(file instanceof Blob)) throw new HttpError(400, "audio file is required");
  if (file.size > MAX_AUDIO_BYTES) throw new HttpError(413, "Audio is too large (4 MB maximum)");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (bytes.length < 44 || tag(0) !== "RIFF" || tag(8) !== "WAVE") throw new HttpError(400, "Audio must be a WAV file");
  return bytes;
}

export async function publishBundle(owner: string, name: string, description: string, wav: Uint8Array) {
  const mb = Math.ceil(wav.length / 1e6);
  if (!(await spend(`upload:${owner}`, mb, 50))) throw new HttpError(429, "Daily upload limit reached");
  const audioBlobId = await storeBlob(wav, owner);
  const manifest = {
    version: 2,
    owner,
    name,
    description,
    createdAt: Date.now(),
    sha256: createHash("sha256").update(wav).digest("hex"),
    blobs: { "preview.wav": { blobId: audioBlobId, size: wav.length } },
  };
  const manifestBlobId = await storeBlob(new TextEncoder().encode(JSON.stringify(manifest)), owner);
  await db(
    `INSERT INTO voice_bundles (manifest_blob_id, owner, name, description, audio_blob_id)
     VALUES ($1,$2,$3,$4,$5) ON CONFLICT (manifest_blob_id) DO NOTHING`,
    [manifestBlobId, owner, name, description, audioBlobId],
  );
  return { uri: URI + manifestBlobId, previewUrl: previewUrl(audioBlobId) };
}

const previewUrl = (blobId: string) => `/api/walrus/blobs/${encodeURIComponent(blobId)}`;

/**
 * The bundle behind an on-chain voice. Requiring the uploader to equal the on-chain
 * owner stops someone registering another creator's URI and using it as their own.
 */
async function bundleFor(voice: Voice): Promise<Bundle | null> {
  if (!voice.modelUri.startsWith(URI)) return null;
  const [bundle] = await db<Bundle>(
    `SELECT * FROM voice_bundles WHERE manifest_blob_id = $1 AND owner = $2 AND NOT deleted`,
    [voice.modelUri.slice(URI.length), voice.owner],
  );
  return bundle ?? null;
}

export async function usableVoice(objectId: string) {
  const voice = await getVoice(objectId);
  const bundle = await bundleFor(voice);
  if (!bundle) throw new HttpError(404, "This voice has no audio on VoiceVault. Its creator needs to upload it again.");
  return { voice, bundle };
}

const describe = (voice: Voice, bundle: Bundle) => ({
  ...voice,
  price: mistToSui(voice.priceMist),
  description: bundle.description,
  previewUrl: previewUrl(bundle.audio_blob_id),
});

export async function marketplace(owner?: string) {
  const voices = await listVoices(owner);
  const described = await Promise.all(
    voices.map(async (voice) => {
      const bundle = await bundleFor(voice);
      return bundle ? describe(voice, bundle) : null;
    }),
  );
  return described.filter((v) => v !== null);
}

export async function removeBundle(owner: string, uri: string) {
  const rows = await db<Bundle>(
    `UPDATE voice_bundles SET deleted = true WHERE manifest_blob_id = $1 AND owner = $2 AND NOT deleted RETURNING *`,
    [uri.startsWith(URI) ? uri.slice(URI.length) : uri, owner],
  );
  if (!rows.length) throw new HttpError(404, "Voice bundle not found");
  if (rows[0].eleven_voice_id) await eleven.deleteVoice(rows[0].eleven_voice_id).catch(() => {});
}

/** Clones on first use, because ElevenLabs voice slots are limited. */
export async function elevenVoiceId(bundle: Bundle): Promise<string> {
  if (bundle.eleven_voice_id) return bundle.eleven_voice_id;
  // Voice slots are shared by the whole site, so one wallet cannot take them all.
  const [{ count }] = await db<{ count: number }>(
    `SELECT count(*)::int AS count FROM voice_bundles WHERE owner=$1 AND eleven_voice_id IS NOT NULL AND NOT deleted`,
    [bundle.owner],
  );
  if (count >= MAX_CLONES_PER_OWNER) throw new HttpError(429, "This creator has too many active voices. Delete an old one first.");
  const id = await eleven.cloneVoice(bundle.name, await readBlob(bundle.audio_blob_id));
  const claimed = await db(
    `UPDATE voice_bundles SET eleven_voice_id = $2 WHERE manifest_blob_id = $1 AND eleven_voice_id IS NULL RETURNING 1`,
    [bundle.manifest_blob_id, id],
  );
  if (claimed.length) return id;
  // A concurrent request cloned it first.
  await eleven.deleteVoice(id).catch(() => {});
  const [row] = await db<Bundle>(`SELECT * FROM voice_bundles WHERE manifest_blob_id = $1`, [bundle.manifest_blob_id]);
  return row.eleven_voice_id!;
}

// ── Payments ────────────────────────────────────────────────────────────────

async function record(digest: string, buyer: string, voiceObjectId: string, kind: "license" | "pass") {
  const rows = await db(
    `INSERT INTO payments (tx_digest, buyer, voice_object_id, kind, uses_remaining, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (tx_digest) DO NOTHING RETURNING 1`,
    [digest, buyer, voiceObjectId, kind,
      kind === "pass" ? X402_USES : 0,
      kind === "pass" ? new Date(Date.now() + PASS_HOURS * 3600_000).toISOString() : null],
  );
  if (rows.length) return;
  // Repeating the same redemption is harmless (client retry); anything else is a replay.
  const same = await db(
    `SELECT 1 FROM payments WHERE tx_digest=$1 AND buyer=$2 AND voice_object_id=$3 AND kind=$4`,
    [digest, buyer, voiceObjectId, kind],
  );
  if (!same.length) throw new HttpError(409, "This transaction has already been used");
}

export async function redeemPurchase(buyer: string, voiceObjectId: string, digest: string) {
  const { voice } = await usableVoice(voiceObjectId);
  const tx = await getTransaction(digest);
  const payCall = `${normalizeSuiAddress(PACKAGE_ID)}::payment::pay_with_royalty_split`;
  if (tx.sender !== buyer) throw new HttpError(402, "Transaction was not sent by your wallet");
  if (!tx.calls.includes(payCall)) throw new HttpError(402, "Transaction is not a VoiceVault payment");
  // The contract does not check the price, so the server does.
  const due = splitPayment(BigInt(voice.priceMist));
  const creatorDue = due.creator + due.royalty; // royalties go to the creator
  if (tx.received(voice.owner) < creatorDue || tx.received(PLATFORM_ADDRESS) < due.platformFee) {
    throw new HttpError(402, "Payment does not cover this voice's price");
  }
  await record(digest, buyer, voice.objectId, "license");
}

export async function redeemPass(buyer: string, voiceObjectId: string, digest: string) {
  const { voice } = await usableVoice(voiceObjectId);
  const tx = await getTransaction(digest);
  if (tx.sender !== buyer) throw new HttpError(402, "Transaction was not sent by your wallet");
  // Wallets may add framework calls to draw the coin, so only our own calls are disallowed.
  if (tx.calls.some((call) => call.startsWith(`${normalizeSuiAddress(PACKAGE_ID)}::`))) throw new HttpError(402, "A pay-per-use payment must be a plain SUI transfer");
  if (!(Date.now() - tx.timestamp < PASS_MAX_AGE_MS)) throw new HttpError(402, "Transaction is too old");
  if (tx.received(voice.owner) < X402_PRICE_MIST) throw new HttpError(402, "Payment is below the pay-per-use price");
  await record(digest, buyer, voice.objectId, "pass");
}

export async function library(user: string) {
  const rows = await db<{ voice_object_id: string; kind: string; uses: number }>(
    `SELECT voice_object_id,
            CASE WHEN bool_or(kind='license') THEN 'license' ELSE 'pass' END AS kind,
            COALESCE(SUM(uses_remaining) FILTER (WHERE expires_at > now()), 0)::int AS uses
     FROM payments WHERE buyer=$1 GROUP BY voice_object_id`,
    [user],
  );
  const own = (await marketplace(user)).map((v) => ({ ...v, access: "owner" as const, usesRemaining: null }));
  const bought = await Promise.all(
    rows
      .filter((r) => r.kind === "license" || r.uses > 0)
      .map(async (r) => {
        try {
          const { voice, bundle } = await usableVoice(r.voice_object_id);
          return { ...describe(voice, bundle), access: r.kind as "license" | "pass", usesRemaining: r.kind === "pass" ? r.uses : null };
        } catch (error) {
          if (error instanceof HttpError && error.status === 404) return null; // deleted by creator
          throw error;
        }
      }),
  );
  return [...own, ...bought.filter((v) => v !== null && !own.some((o) => o.objectId === v.objectId))];
}

const ttsLimit = () => Number(process.env.TTS_DAILY_CHAR_LIMIT || 10_000);
const globalTtsLimit = () => Number(process.env.TTS_GLOBAL_DAILY_CHAR_LIMIT || 100_000);

export async function chargeQuota(user: string, characters: number) {
  if (!(await spend(`tts:${user}`, characters, ttsLimit()))) throw new HttpError(429, "Daily generation limit reached");
  if (!(await spend("tts:all", characters, globalTtsLimit()))) {
    await refund(`tts:${user}`, characters);
    throw new HttpError(429, "Service is at capacity today");
  }
}

export async function speak(user: string, voiceObjectId: string, text: string): Promise<ArrayBuffer> {
  const { voice, bundle } = await usableVoice(voiceObjectId);
  let passDigest: string | null = null;
  if (voice.owner !== user) {
    const license = await db(`SELECT 1 FROM payments WHERE buyer=$1 AND voice_object_id=$2 AND kind='license'`, [user, voice.objectId]);
    if (!license.length) {
      const [pass] = await db<{ tx_digest: string }>(
        `UPDATE payments SET uses_remaining = uses_remaining - 1
         WHERE tx_digest = (SELECT tx_digest FROM payments
             WHERE buyer=$1 AND voice_object_id=$2 AND kind='pass' AND uses_remaining > 0 AND expires_at > now()
             ORDER BY expires_at LIMIT 1)
           AND uses_remaining > 0
         RETURNING tx_digest`,
        [user, voice.objectId],
      );
      if (!pass) throw new HttpError(402, "Buy a license or a pay-per-use pass for this voice");
      passDigest = pass.tx_digest;
    }
  }
  let charged = false;
  try {
    await chargeQuota(user, text.length);
    charged = true;
    return await eleven.textToSpeech(await elevenVoiceId(bundle), text);
  } catch (error) {
    if (charged) await Promise.all([refund(`tts:${user}`, text.length), refund("tts:all", text.length)]);
    // A failed generation must not cost the buyer a use.
    if (passDigest) await db(`UPDATE payments SET uses_remaining = uses_remaining + 1 WHERE tx_digest=$1`, [passDigest]);
    throw error;
  }
}
