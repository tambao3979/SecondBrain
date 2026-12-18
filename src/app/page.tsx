import { configured, demo, session } from "@/server/auth";
import { context } from "@/server/db";
import { workspace } from "@/server/workspace";
import { Login, Desk } from "@/features/Desk";
export const dynamic = "force-dynamic";
export default async function Page() {
  const user = await session();
  if (!user) return <Login demo={demo()} ready={configured()} />;
  const initial = await context(user.userId).tx((db) =>
    workspace(db, user.email),
  );
  return <Desk initial={initial} />;
}
