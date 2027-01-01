import { route } from "@/server/http";
import { db } from "@/server/db";

export const dynamic = "force-dynamic";

export const GET = route(async () => {
  await db("SELECT 1");
  return {
    ok: true,
    configured: { session: !!process.env.SESSION_SECRET, elevenlabs: !!process.env.ELEVENLABS_API_KEY },
  };
});
