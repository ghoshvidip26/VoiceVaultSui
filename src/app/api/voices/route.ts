import { z } from "zod";
import { requireUser } from "@/server/auth";
import { jsonBody, route } from "@/server/http";
import { marketplace, publishBundle, readWav, removeBundle } from "@/server/voices";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

export const GET = route(async (req) => {
  const owner = new URL(req.url).searchParams.get("owner") ?? undefined;
  if (owner && !/^0x[0-9a-fA-F]{64}$/.test(owner)) return { voices: [] };
  return { voices: await marketplace(owner) };
});

const fields = z.object({ name: z.string().trim().min(1).max(80), description: z.string().trim().max(500) });

export const POST = route(async (req) => {
  const owner = requireUser(req);
  const form = await req.formData();
  const { name, description } = fields.parse({ name: form.get("name"), description: form.get("description") ?? "" });
  return publishBundle(owner, name, description, await readWav(form.get("audio")));
});

export const DELETE = route(async (req) => {
  const owner = requireUser(req);
  const { uri } = z.object({ uri: z.string() }).parse(await jsonBody(req));
  await removeBundle(owner, uri);
  return { ok: true };
});
