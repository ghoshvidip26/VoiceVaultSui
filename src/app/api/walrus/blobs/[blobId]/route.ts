import { db } from "@/server/db";
import { HttpError, route } from "@/server/http";
import { readBlob } from "@/server/walrus";

/** Previews only: this is not an open proxy for arbitrary blobs. */
export const GET = route<{ params: Promise<{ blobId: string }> }>(async (_req, ctx) => {
  const { blobId } = await ctx.params;
  const known = await db(`SELECT 1 FROM voice_bundles WHERE audio_blob_id=$1 AND NOT deleted`, [blobId]);
  if (!known.length) throw new HttpError(404, "Not found");
  return new Response(await readBlob(blobId), {
    headers: { "content-type": "audio/wav", "cache-control": "public, max-age=3600" },
  });
});
