// Values shared by browser and server. NEXT_PUBLIC_* are inlined at build time.
export const PACKAGE_ID =
  process.env.NEXT_PUBLIC_SUI_PACKAGE_ID ||
  "0x1ad12f0fd581dbd4fef7a30c9cff9bececfca1da450fe53257791502b3db073d";

export const PLATFORM_ADDRESS =
  process.env.NEXT_PUBLIC_PLATFORM_ADDRESS ||
  "0x00fe9f516cc03adabcb1c521ecb82f9d2c5c9a42102b5e9895939b63d098df70";

export const SUI_GRPC_URL =
  process.env.NEXT_PUBLIC_SUI_GRPC_URL || "https://fullnode.testnet.sui.io:443";

export const X402_PRICE_MIST = BigInt(process.env.NEXT_PUBLIC_X402_PRICE_MIST || "100000000");
export const X402_USES = Number(process.env.NEXT_PUBLIC_X402_USES || 2);

export const PLATFORM_FEE_BPS = 250n;
export const ROYALTY_BPS = 1000n;
export const MAX_TTS_CHARS = 1000;
export const MAX_AUDIO_BYTES = 4_000_000; // Vercel caps request bodies at 4.5 MB

/** Same integer math as payment.move. */
export function splitPayment(totalMist: bigint) {
  const platformFee = (totalMist * PLATFORM_FEE_BPS) / 10_000n;
  const royalty = ((totalMist - platformFee) * ROYALTY_BPS) / 10_000n;
  return { platformFee, royalty, creator: totalMist - platformFee - royalty };
}

export const mistToSui = (mist: bigint | string) => Number(mist) / 1e9;
export const suiToMist = (sui: number) => BigInt(Math.round(sui * 1e9));
