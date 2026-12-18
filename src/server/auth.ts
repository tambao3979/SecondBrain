import { createHash, randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { z } from "zod";
import { Problem } from "./core";
import { pool } from "./db";
const KEY = "brain-session";
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
function auth() {
  return createClient(
    process.env.SUPABASE_URL!,
    process.env.SUPABASE_ANON_KEY!,
    {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    },
  ).auth;
}
export const demo = () =>
  Boolean(
    process.env.DEMO_DIR &&
    process.env.DEMO_PASSWORD &&
    process.env.DATABASE_URL?.includes("@127.0.0.1:"),
  );
export const configured = () =>
  Boolean(
    process.env.DATABASE_URL &&
    (demo() ||
      (!process.env.DEMO_DIR &&
        process.env.SUPABASE_URL &&
        process.env.SUPABASE_ANON_KEY)),
  );
const invalid = () =>
  new Problem(
    403,
    "Thông tin đăng nhập không đúng hoặc tài khoản chưa được cấp quyền.",
  );
export async function login(body: unknown) {
  if (!configured())
    throw new Problem(503, "Máy chủ chưa có cấu hình đăng nhập.");
  const { email, password } = z
    .object({
      email: z.email().max(254),
      password: z.string().max(1024).optional(),
    })
    .parse(body);
  let userId: string,
    access: string | null = null,
    refresh: string | null = null,
    expires: number | null = null;
  if (demo()) {
    if (!["an@example.test", "binh@example.test"].includes(email))
      throw invalid();
    userId = (
      await pool().query("select id from auth.users where email=$1", [email])
    ).rows[0].id;
  } else {
    if (!password) throw invalid();
    const { data, error } = await auth().signInWithPassword({
      email,
      password,
    });
    if (error || !data.session) throw invalid();
    userId = data.user.id;
    access = data.session.access_token;
    refresh = data.session.refresh_token;
    expires = data.session.expires_at ?? 0;
  }
  const token = randomBytes(32).toString("hex");
  await pool().query(
    "delete from brain_private.sessions where valid_until<=now()",
  );
  await pool().query(
    "insert into brain_private.sessions(token_hash,owner,email,access_token,refresh_token,refresh_after) values($1,$2,$3,$4,$5,to_timestamp($6))",
    [digest(token), userId, email, access, refresh, expires],
  );
  (await cookies()).set(KEY, token, {
    httpOnly: true,
    secure: !demo() && process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 14 * 86400,
  });
  return { ok: true };
}
export async function logout(expected: string | null) {
  const store = await cookies(),
    token = store.get(KEY)?.value;
  if (token) {
    const removed = await pool().query(
      "delete from brain_private.sessions where token_hash=$1 and ($2::text is null or owner::text=$2)",
      [digest(token), expected],
    );
    if (expected && !removed.rowCount)
      throw new Problem(401, "Phiên đã hết hạn hoặc tài khoản đã thay đổi.");
  }
  store.delete(KEY);
  return { ok: true };
}
export async function session() {
  const token = (await cookies()).get(KEY)?.value;
  if (!token || !configured()) return null;
  const hash = digest(token);
  const db = await pool().connect();
  try {
    await db.query("begin");
    const row = (
      await db.query(
        "select *,refresh_after<now()+interval '1 minute' as renew from brain_private.sessions where token_hash=$1 and valid_until>now() for update",
        [hash],
      )
    ).rows[0];
    if (!row) return null;
    if (!demo()) {
      if (!row.access_token) return null;
      const api = auth();
      if (row.renew) {
        const { data, error } = await api.refreshSession({
          refresh_token: row.refresh_token,
        });
        if (error || !data.session || data.user?.id !== row.owner) return null;
        await db.query(
          "update brain_private.sessions set access_token=$2,refresh_token=$3,refresh_after=to_timestamp($4) where token_hash=$1",
          [
            hash,
            data.session.access_token,
            data.session.refresh_token,
            data.session.expires_at,
          ],
        );
      } else {
        const { data, error } = await api.getUser(row.access_token);
        if (error || data.user?.id !== row.owner) return null;
      }
    }
    return { userId: row.owner as string, email: row.email as string };
  } finally {
    try {
      await db.query("commit");
    } finally {
      db.release();
    }
  }
}
