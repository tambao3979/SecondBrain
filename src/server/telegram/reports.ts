import { createHash } from "node:crypto";
import { local, clock } from "@/domain/today";
import type { DB, Context } from "@/server/core";
import type { Owner } from "./drafts";
import { clip, type BotApi } from "./api";

export function requestKey(owner: Owner, value: string) {
  const hash = createHash("sha256")
    .update(["telegram", owner.botId, owner.chatId, value].join(":"))
    .digest("hex");
  return {
    hash,
    id: [
      hash.slice(0, 8),
      hash.slice(8, 12),
      "8" + hash.slice(13, 16),
      "a" + hash.slice(17, 20),
      hash.slice(20, 32),
    ].join("-"),
  };
}
export async function agenda(db: DB) {
  const date = local(db.now),
    start = date.startOf("day"),
    end = start.plus({ days: 1 });
  const entries = await db.q<{
    title: string;
    starts_at: string;
    ends_at: string;
  }>(
    "select title,starts_at,ends_at from calendar_entries where user_id=$1 and cancelled_at is null and ends_at>$2 and starts_at<$3 order by starts_at limit 11",
    [db.userId, start.toISO(), end.toISO()],
  );
  const tasks = await db.q<{ title: string; due_at: string | null }>(
    "select title,due_at from tasks where user_id=$1 and status='open' and (due_at<$2 or due_at is null) order by (due_at>=$3) desc nulls last,due_at,priority,created_at limit 11",
    [db.userId, end.toISO(), db.now],
  );
  const lines = [
    "Hôm nay · " + date.toFormat("dd/MM/yyyy") + " · giờ Việt Nam",
    "",
    entries.length ? "Lịch" : "Không có lịch.",
  ];
  for (const e of entries.slice(0, 10))
    lines.push(
      clock(e.starts_at) + "–" + clock(e.ends_at) + " · " + clip(e.title, 105),
    );
  if (entries.length > 10) lines.push("… Xem lịch đầy đủ trên web.");
  lines.push("", tasks.length ? "Việc cần làm" : "Không có việc đến hạn.");
  for (const t of tasks.slice(0, 10))
    lines.push(
      (!t.due_at
        ? "Không hạn"
        : Date.parse(t.due_at) < Date.parse(db.now)
          ? "Quá hạn " + local(t.due_at).toFormat("dd/MM HH:mm")
          : "Hạn " + clock(t.due_at)) +
        " · " +
        clip(t.title, 105),
    );
  if (tasks.length > 10) lines.push("… Xem thêm việc trên web.");
  return lines.join("\n");
}
// A short lease avoids simultaneous sends; a failed delivery can retry in five minutes.
export async function morning(
  ctx: Context,
  owner: Owner,
  at: string,
  send: BotApi["send"],
) {
  const time = local(ctx.now);
  if (!at || time.toFormat("HH:mm") < at || time.hour >= 12) return;
  const key = requestKey(owner, "morning:" + time.toISODate());
  const report = await ctx.tx(async (db) => {
    const claim = await db.q(
      "insert into operations(request_id,action,input_hash,result_ids) values($1,'telegram:morning',$2,'{\"pending\":true}') on conflict(user_id,request_id) do update set result_ids=excluded.result_ids where operations.action='telegram:morning' and operations.result_ids ? 'pending' and operations.updated_at<now()-interval '5 minutes' returning id",
      [key.id, key.hash],
    );
    if (claim.length) return agenda(db);
  });
  if (!report) return false;
  await send(owner.chatId, { text: "Chào buổi sáng!\n" + report });
  await ctx.tx((db) =>
    db.q(
      "update operations set result_ids='{}' where user_id=$1 and request_id=$2",
      [db.userId, key.id],
    ),
  );
  return true;
}
