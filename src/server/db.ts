import { neon } from "@neondatabase/serverless";

export type Query = <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<T[]>;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS voice_bundles (
     manifest_blob_id text PRIMARY KEY,
     owner text NOT NULL,
     name text NOT NULL,
     description text NOT NULL DEFAULT '',
     audio_blob_id text NOT NULL,
     eleven_voice_id text,
     deleted boolean NOT NULL DEFAULT false,
     created_at timestamptz NOT NULL DEFAULT now())`,
  // One row per redeemed transaction, so a digest can never be spent twice.
  `CREATE TABLE IF NOT EXISTS payments (
     tx_digest text PRIMARY KEY,
     buyer text NOT NULL,
     voice_object_id text NOT NULL,
     kind text NOT NULL CHECK (kind IN ('license','pass')),
     uses_remaining integer NOT NULL DEFAULT 0,
     expires_at timestamptz,
     created_at timestamptz NOT NULL DEFAULT now())`,
  `CREATE INDEX IF NOT EXISTS payments_buyer ON payments (buyer, voice_object_id)`,
  `CREATE TABLE IF NOT EXISTS agents (
     id text PRIMARY KEY,
     owner text NOT NULL,
     status text NOT NULL DEFAULT 'live',
     config jsonb NOT NULL,
     eleven_agent_id text NOT NULL,
     calls_count integer NOT NULL DEFAULT 0,
     created_at timestamptz NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS usage_counters (
     key text NOT NULL,
     day date NOT NULL DEFAULT current_date,
     amount integer NOT NULL,
     PRIMARY KEY (key, day))`,
];

async function connect(): Promise<Query> {
  const url = process.env.DATABASE_URL;
  let run: Query;
  if (url && !url.startsWith("pglite:")) {
    const sql = neon(url);
    run = async <T>(text: string, params: unknown[] = []) => (await sql.query(text, params)) as T[];
  } else {
    if (!url && process.env.VERCEL) throw new Error("DATABASE_URL is required on Vercel");
    // Local development and tests: embedded Postgres. "pglite:memory" keeps nothing.
    const { PGlite } = await import("@electric-sql/pglite");
    const dir = url?.slice("pglite:".length) || ".data/pg";
    if (dir !== "memory") (await import("node:fs")).mkdirSync(dir, { recursive: true });
    const pg = new PGlite(dir === "memory" ? undefined : dir);
    run = async <T>(text: string, params: unknown[] = []) => (await pg.query(text, params)).rows as T[];
  }
  for (const statement of SCHEMA) await run(statement);
  return run;
}

const globals = globalThis as unknown as { voiceVaultDb?: Promise<Query> };

export const db: Query = async <T>(sql: string, params?: unknown[]) => {
  globals.voiceVaultDb ??= connect().catch((error) => {
    globals.voiceVaultDb = undefined;
    throw error;
  });
  return (await globals.voiceVaultDb)<T>(sql, params);
};

/** Daily quota. Throws nothing; returns false when the addition would exceed the limit. */
export async function spend(key: string, amount: number, limit: number): Promise<boolean> {
  if (amount > limit) return false;
  const rows = await db(
    `INSERT INTO usage_counters (key, amount) VALUES ($1, $2)
     ON CONFLICT (key, day) DO UPDATE SET amount = usage_counters.amount + $2
       WHERE usage_counters.amount + $2 <= $3
     RETURNING amount`,
    [key, amount, limit],
  );
  return rows.length > 0;
}

/** Gives back quota for work that failed. */
export async function refund(key: string, amount: number) {
  await db(`UPDATE usage_counters SET amount = amount - $2 WHERE key = $1 AND day = current_date`, [key, amount]);
}
