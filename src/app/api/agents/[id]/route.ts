import { z } from "zod";
import { removeAgent, setStatus } from "@/server/agents";
import { requireUser } from "@/server/auth";
import { jsonBody, route } from "@/server/http";

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = route<Ctx>(async (req, ctx) => {
  const owner = requireUser(req);
  const { status } = z.object({ status: z.enum(["live", "paused"]) }).parse(await jsonBody(req));
  return { agent: await setStatus(owner, (await ctx.params).id, status) };
});

export const DELETE = route<Ctx>(async (req, ctx) => {
  await removeAgent(requireUser(req), (await ctx.params).id);
  return { ok: true };
});
