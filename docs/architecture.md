# Architecture

```text
Browser (Next.js, Sui dApp Kit)
  |-- signs transactions --> Sui testnet (gRPC-web)
  |-- HTTPS --> Next.js route handlers (Vercel functions)
  |                |-- reads objects and transactions --> Sui GraphQL
  |                |-- stores and reads samples -------> Walrus
  |                |-- clones, speaks, agents ---------> ElevenLabs
  |                `-- records ------------------------> Postgres (Neon)
  `-- live agent call (signed URL) --> ElevenLabs Agents
```

## Layout

| Path | Contents |
| --- | --- |
| `src/app/` | Pages and `api/` route handlers |
| `src/views/`, `src/components/` | UI |
| `src/lib/` | Browser code and shared constants |
| `src/server/` | Auth, database, Sui, Walrus, ElevenLabs, business rules |
| `contracts/` | Move package |
| `tests/` | API (`*.test.ts`), browser (`e2e/`), real services (`live/`) |

## API

| Route | Methods | Purpose |
| --- | --- | --- |
| `/api/health` | GET | Database and configuration check |
| `/api/auth/session` | GET, POST, DELETE | Wallet sign-in |
| `/api/voices` | GET, POST, DELETE | Marketplace list, upload a sample, remove it |
| `/api/walrus/blobs/[blobId]` | GET | Play the preview of a listed voice |
| `/api/tts/generate` | POST | Speech with an owned, licensed or passed voice |
| `/api/tts/clone` | POST | One-off speech from a supplied sample |
| `/api/library` | GET | Voices the wallet may use |
| `/api/purchases` | POST | Redeem a license payment |
| `/api/passes` | POST | Redeem a pay-per-use payment |
| `/api/agents` | GET, POST | List and create agents |
| `/api/agents/[id]` | PATCH, DELETE | Pause, resume, delete |
| `/api/agents/[id]/session` | POST | Signed URL for a call |

## Sign-in

The wallet signs a message naming the site, address and time. The server verifies it and sets an HMAC-signed, HttpOnly cookie valid for 24 hours. zkLogin signatures are verified through Sui; others offline.

## Voices

1. The browser converts the recording or file to mono WAV, at most 60 seconds (Vercel limits request bodies to 4.5 MB).
2. The server stores the audio and a manifest on Walrus and records the bundle.
3. The creator registers `walrus://<manifest>` on chain with `voice_identity::register_voice`.
4. A voice is listed only if the wallet that uploaded the bundle owns the on-chain object. Registering someone else's URI does nothing.
5. The ElevenLabs clone is made on first use.

## Access

| Access | How | Checked |
| --- | --- | --- |
| Owner | Owns the `VoiceIdentity` | On each request |
| License | `payment::pay_with_royalty_split` | Sender, the call, creator and platform amounts against the on-chain price |
| Pass (2 uses, 24 hours) | Plain SUI transfer to the creator | Sender, amount, less than 7 days old |

A transaction digest can be redeemed once. The browser keeps unredeemed payments and retries them, because the indexer lags the chain.

## Deployed contract versus `contracts/`

The package on testnet is older than the source: no voice registry, no `voice_id` on payments, no `LicensePass`. The app reads each function's parameter count to build the right call, and keeps licenses in Postgres.
