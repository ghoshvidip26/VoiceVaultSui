import { startSession } from "@/server/agents";
import { requireUser } from "@/server/auth";
import { route } from "@/server/http";

export const POST = route<{ params: Promise<{ id: string }> }>(async (req, ctx) =>
  startSession(requireUser(req), (await ctx.params).id),
);
