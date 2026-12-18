import { pool, context } from "@/server/db";
export async function newUser() {
  if (!process.env.DEMO_DIR) throw new Error("Chỉ chạy với DB thử");
  const id = crypto.randomUUID();
  await pool().query("insert into auth.users values($1,$2)", [
    id,
    id + "@example.test",
  ]);
  await context(id).tx(async () => {});
  return id;
}
