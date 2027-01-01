import { NextResponse } from "next/server";
import { z } from "zod";
import { createSession, readSession, SESSION_COOKIE } from "@/server/auth";
import { jsonBody, route } from "@/server/http";

const input = z.object({ address: z.string(), issuedAt: z.string(), signature: z.string().max(5000) });

export const GET = route(async (req) => ({ address: readSession(req) }));

export const POST = route(async (req) => {
  const { address, cookie } = await createSession(req, input.parse(await jsonBody(req)));
  return NextResponse.json({ address }, { headers: { "set-cookie": cookie } });
});

export const DELETE = route(async () =>
  NextResponse.json({ ok: true }, { headers: { "set-cookie": `${SESSION_COOKIE}=; Path=/; HttpOnly; Max-Age=0` } }),
);
