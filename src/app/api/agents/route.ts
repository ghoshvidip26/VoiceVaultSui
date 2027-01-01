import { agentInput, createAgent, listAgents } from "@/server/agents";
import { requireUser } from "@/server/auth";
import { jsonBody, route } from "@/server/http";

export const maxDuration = 300;

export const GET = route(async (req) => ({ agents: await listAgents(requireUser(req)) }));

export const POST = route(async (req) => {
  const owner = requireUser(req);
  return { agent: await createAgent(owner, agentInput.parse(await jsonBody(req))) };
});
