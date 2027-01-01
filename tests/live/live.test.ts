// Runs the app's own server and transaction code against the real services: npm run test:live
// Nothing is written on chain (transactions are only simulated). The Walrus test stores a small blob.
// The ElevenLabs test needs ELEVENLABS_API_KEY and spends a few hundred characters of quota.
import { randomBytes } from "node:crypto";
import { describe, expect, test } from "vitest";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import type { Transaction } from "@mysten/sui/transactions";
import { buyLicenseTx, deleteVoiceTx, registerVoiceTx, transferTx } from "../../src/lib/contractCalls";
import { dAppKit } from "../../src/lib/dapp-kit";
import { PLATFORM_ADDRESS } from "../../src/lib/config";
import { getTransaction, getVoice, listVoices } from "../../src/server/chain";
import * as elevenlabs from "../../src/server/elevenlabs";
import { LLM_IDS } from "../../src/lib/llms";
import { readBlob, storeBlob } from "../../src/server/walrus";

async function simulate(sender: string, tx: Transaction) {
  tx.setSender(sender);
  const result = await dAppKit.getClient().core.simulateTransaction({ transaction: tx, checksEnabled: false });
  const outcome = result.$kind === "Transaction" ? result.Transaction : result.FailedTransaction;
  expect(outcome.status).toEqual({ success: true, error: null });
}

describe("Sui testnet", () => {
  test("reads voices and a past transaction over GraphQL", async () => {
    const voices = await listVoices();
    expect(voices.length).toBeGreaterThan(0);
    expect(await getVoice(voices[0].objectId)).toEqual(voices[0]);
    const tx = await getTransaction("hxTnACKwEWBMU2aBxJqSLATjnv6bMQZ9u3kKp1H8Ns1");
    expect(tx.sender).toMatch(/^0x[0-9a-f]{64}$/);
    expect(tx.received(tx.sender)).toBeLessThan(0n);
  });

  test("the deployed contract accepts the app's register and delete transactions", async () => {
    const [voice] = await listVoices();
    const sender = new Ed25519Keypair().toSuiAddress();
    await simulate(sender, await registerVoiceTx(sender, { name: "Live check", modelUri: "walrus://check", rights: "commercial", price: 0.1 }));
    await simulate(voice.owner, await deleteVoiceTx(voice.objectId));
  });

  test("the deployed contract accepts the app's payment and transfer transactions", async () => {
    // Simulation still needs a sender that holds coins, so borrow an existing creator's address.
    const voices = await listVoices();
    const client = dAppKit.getClient();
    let payer: string | undefined;
    for (const { owner } of voices) {
      const { balance } = await client.core.getBalance({ owner });
      if (BigInt(balance.balance) > 1_000_000n) {
        payer = owner;
        break;
      }
    }
    expect(payer, "no existing creator holds any SUI").toBeDefined();
    await simulate(payer!, await buyLicenseTx(voices[0].objectId, voices[0].owner, "1000000"));
    await simulate(payer!, transferTx(PLATFORM_ADDRESS, 1_000_000n));
  });
});

test("Walrus stores and returns a blob", { timeout: 180_000 }, async () => {
  const data = new Uint8Array(randomBytes(2048));
  const blobId = await storeBlob(data, new Ed25519Keypair().toSuiAddress());
  expect(Buffer.from(await readBlob(blobId))).toEqual(Buffer.from(data));
});

/** 16-bit mono WAV around raw PCM. */
function wav(pcm: Buffer, rate: number) {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return new Uint8Array(Buffer.concat([header, pcm]));
}

test.skipIf(!process.env.ELEVENLABS_API_KEY)("ElevenLabs clones, speaks and runs an agent", { timeout: 300_000 }, async () => {
  const headers = { "xi-api-key": process.env.ELEVENLABS_API_KEY!, "content-type": "application/json" };
  const api = "https://api.elevenlabs.io/v1";
  const { voices } = await (await fetch(`${api}/voices`, { headers })).json();
  const text = "This is a short reference recording used to check that voice cloning works from end to end. ".repeat(3);
  const sample = await fetch(`${api}/text-to-speech/${voices[0].voice_id}?output_format=pcm_16000`, {
    method: "POST",
    headers,
    body: JSON.stringify({ text, model_id: "eleven_multilingual_v2" }),
  });
  expect(sample.status).toBe(200);

  const voiceId = await elevenlabs.cloneVoice("voicevault-live-check", wav(Buffer.from(await sample.arrayBuffer()), 16_000));
  try {
    expect((await elevenlabs.textToSpeech(voiceId, "Hello from the clone.")).byteLength).toBeGreaterThan(1000);
    // Every model offered on the Deploy page must be accepted.
    for (const llm of LLM_IDS) {
      const agentId = await elevenlabs.createAgent({ name: "voicevault-live-check", prompt: "Be brief.", llm, voiceId, greeting: "Hi." });
      try {
        expect(await elevenlabs.signedUrl(agentId)).toMatch(/^wss:\/\//);
      } finally {
        await elevenlabs.deleteAgent(agentId);
      }
    }
  } finally {
    await elevenlabs.deleteVoice(voiceId);
  }
});
