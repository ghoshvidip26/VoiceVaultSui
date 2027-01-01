import { randomUUID } from "node:crypto";
import { z } from "zod";
import { db, spend } from "./db";
import * as eleven from "./elevenlabs";
import { elevenVoiceId, usableVoice } from "./voices";
import { HttpError } from "./http";
import { LLM_IDS } from "@/lib/llms";

export const agentInput = z.object({
  voiceObjectId: z.string().min(1),
  agentName: z.string().trim().min(1).max(80),
  templateId: z.string().max(30).default("custom"),
  systemPrompt: z.string().trim().min(1).max(4000),
  llm: z.enum(LLM_IDS),
  pricePerCall: z.number().min(0).max(1000).default(0.1),
});

interface Row {
  id: string;
  owner: string;
  status: "live" | "paused";
  config: Record<string, unknown>;
  eleven_agent_id: string;
  calls_count: number;
}

const present = (row: Row) => ({ id: row.id, status: row.status, calls_count: row.calls_count, ...row.config });

async function owned(owner: string, id: string): Promise<Row> {
  const [row] = await db<Row>(`SELECT * FROM agents WHERE id=$1 AND owner=$2`, [id, owner]);
  if (!row) throw new HttpError(404, "Agent not found");
  return row;
}

export async function listAgents(owner: string) {
  return (await db<Row>(`SELECT * FROM agents WHERE owner=$1 ORDER BY created_at DESC`, [owner])).map(present);
}

export async function createAgent(owner: string, input: z.infer<typeof agentInput>) {
  const { voice, bundle } = await usableVoice(input.voiceObjectId);
  if (voice.owner !== owner) throw new HttpError(403, "Agents can only use your own voice");
  const [{ count }] = await db<{ count: number }>(`SELECT count(*)::int AS count FROM agents WHERE owner=$1`, [owner]);
  if (count >= 10) throw new HttpError(429, "Agent limit reached (10 per wallet)");
  // The count above can be raced by parallel requests; this atomic daily counter cannot.
  if (!(await spend(`agent:${owner}`, 1, 10))) throw new HttpError(429, "Daily agent creation limit reached");
  const elevenAgentId = await eleven.createAgent({
    name: input.agentName,
    prompt: input.systemPrompt,
    llm: input.llm,
    voiceId: await elevenVoiceId(bundle),
    greeting: `Hi, this is ${input.agentName}. How can I help you?`,
  });
  const config = {
    agent_name: input.agentName,
    template_id: input.templateId,
    system_prompt: input.systemPrompt,
    llm_provider: input.llm,
    price_per_call: input.pricePerCall,
    voice_name: voice.name,
    voice_object_id: voice.objectId,
  };
  const [row] = await db<Row>(
    `INSERT INTO agents (id, owner, config, eleven_agent_id) VALUES ($1,$2,$3,$4) RETURNING *`,
    [randomUUID(), owner, JSON.stringify(config), elevenAgentId],
  );
  return present(row);
}

export async function setStatus(owner: string, id: string, status: "live" | "paused") {
  await owned(owner, id);
  const [row] = await db<Row>(`UPDATE agents SET status=$2 WHERE id=$1 RETURNING *`, [id, status]);
  return present(row);
}

export async function removeAgent(owner: string, id: string) {
  const row = await owned(owner, id);
  await eleven.deleteAgent(row.eleven_agent_id);
  await db(`DELETE FROM agents WHERE id=$1`, [id]);
}

export async function startSession(owner: string, id: string) {
  const row = await owned(owner, id);
  if (row.status !== "live") throw new HttpError(409, "Agent is paused");
  await usableVoice(String(row.config.voice_object_id)); // the voice may have been deleted since
  if (!(await spend(`call:${owner}`, 1, Number(process.env.AGENT_DAILY_CALL_LIMIT || 20)))) {
    throw new HttpError(429, "Daily call limit reached");
  }
  if (!(await spend("call:all", 1, Number(process.env.AGENT_GLOBAL_DAILY_CALL_LIMIT || 200)))) {
    throw new HttpError(429, "Service is at capacity today");
  }
  const signedUrl = await eleven.signedUrl(row.eleven_agent_id);
  await db(`UPDATE agents SET calls_count = calls_count + 1 WHERE id=$1`, [id]);
  return { signedUrl };
}
