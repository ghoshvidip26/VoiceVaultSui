import { z } from "zod";
import { requireUser } from "@/server/auth";
import { jsonBody, route } from "@/server/http";
import { redeemPurchase } from "@/server/voices";

const input = z.object({ voiceObjectId: z.string().min(1), txDigest: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,50}$/) });

export const POST = route(async (req) => {
  const user = requireUser(req);
  const { voiceObjectId, txDigest } = input.parse(await jsonBody(req));
  await redeemPurchase(user, voiceObjectId, txDigest);
  return { ok: true };
});
