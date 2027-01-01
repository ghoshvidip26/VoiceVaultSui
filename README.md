# VoiceVault

A voice marketplace on Sui. Creators upload a voice sample, register it on chain and sell access to it. Buyers generate speech in that voice. Creators can also turn their voice into a conversational agent.

One Next.js app: UI and API route handlers, deployed on Vercel.

| Concern | Service |
| --- | --- |
| Voice cloning, speech, voice agents | ElevenLabs |
| Voice samples | Walrus (testnet) |
| Ownership and payments | Sui (testnet), Move sources in `contracts/` |
| Bundles, payments, agents, quotas | Postgres (Neon) |

See [docs/architecture.md](docs/architecture.md) for how the pieces fit.

## Run locally

Needs Node 22+.

```bash
npm install
cp .env.example .env.local   # set ELEVENLABS_API_KEY and SESSION_SECRET
npm run dev                  # http://localhost:6969
```

Without `DATABASE_URL`, an embedded Postgres in `.data/` is used.

If you have a `.env` from the old Python setup, delete it or override it in `.env.local`: its `WALRUS_*` values point at the removed backend.

## Deploy to Vercel

1. Import the repository in Vercel. The root directory is the repository root and the framework is Next.js (`vercel.json`).
2. In the project's **Storage** tab, add **Neon** Postgres. This sets `DATABASE_URL`. Tables are created on first use.
3. In **Settings > Environment Variables**, add:
   - `ELEVENLABS_API_KEY`: instant voice cloning needs a paid ElevenLabs plan.
   - `SESSION_SECRET`: `openssl rand -base64 32`.
4. Deploy, then open `/api/health`. It should report `ok` with `session` and `elevenlabs` both `true`.

The LiveKit, OpenAI, Anthropic and `VITE_*` variables from the old setup are no longer read.

## Test

```bash
npm run typecheck
npm test                     # API routes against local stand-ins for Sui, Walrus and ElevenLabs
npx playwright install chromium
npm run test:e2e             # production build in Chromium with a test wallet
npm run test:live            # real Sui testnet and Walrus; ElevenLabs too if the key is set
```

`test:live` only simulates transactions, so it needs no funded wallet. With `ELEVENLABS_API_KEY` set it uses some of your quota.

`test:e2e` builds into `.next/` with fake service URLs. Run `npm run build` again before `npm start`.

## Limits worth knowing

- The full voice sample is public: it is the marketplace preview and is readable on Walrus, so anyone can copy it.
- Samples expire after 53 days on testnet and are not renewed. Licenses for an expired or deleted voice stop working.
- The contract does not check the price paid. The server does, before granting access.
- ElevenLabs plans cap the number of cloned voices. A voice is cloned on first use and freed when its creator deletes it.
- Agents can only be called by their owner. The price per call is stored but not charged.
- Daily quotas protect your ElevenLabs bill: see the limits in `.env.example`.
- Voices registered before this version have no audio on VoiceVault. Their creators need to delete and register them again.
- Newer `contracts/` source than the deployed package adds a voice registry. After publishing it, set `NEXT_PUBLIC_SUI_PACKAGE_ID` and `NEXT_PUBLIC_SUI_VOICE_REGISTRY_ID`.
