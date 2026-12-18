import { Pool, types } from "pg";
import type { DB, Context } from "./core";
import { z } from "zod";

types.setTypeParser(types.builtins.TIMESTAMPTZ, (s) =>
  new Date(s).toISOString(),
);
const single = globalThis as typeof globalThis & { brainPool?: Pool };
export function pool() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL chưa cấu hình");
  return (single.brainPool ??= new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 6,
    connectionTimeoutMillis: 8000,
  }));
}
export function context(
  userId: string,
  now = (process.env.DEMO_DIR && process.env.DEMO_NOW) || undefined,
): Context {
  z.uuid().parse(userId);
  return {
    userId,
    now: now ?? new Date().toISOString(),
    async tx(work) {
      const client = await pool().connect();
      try {
        await client.query("BEGIN");
        await client.query("SET LOCAL ROLE brain_app");
        await client.query("SET LOCAL search_path=public,extensions");
        await client.query(
          "select set_config('request.jwt.claim.sub',$1,true),pg_advisory_xact_lock(hashtextextended($1,7))",
          [userId],
        );
        const q: DB["q"] = async (sql, values) =>
          (await client.query(sql, values)).rows;
        await q("insert into profiles default values on conflict do nothing");
        // A lock may have waited past the proposed start time.
        const value = await work({
          userId,
          now: now ?? new Date().toISOString(),
          q,
        });
        await client.query("COMMIT");
        return value;
      } catch (e) {
        await client.query("ROLLBACK");
        throw e;
      } finally {
        client.release();
      }
    },
  };
}
