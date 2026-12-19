import { local } from "@/domain/today";
import type { Context } from "@/server/core";
import { clip, TelegramError, type BotApi } from "./api";
import type { Owner } from "./drafts";
import { requestKey } from "./reports";

type ReminderRow = {
  id: string;
  kind: "event" | "block";
  title: string;
  starts_at: string;
  ends_at: string;
};

const LIMIT = 10;

function render(rows: ReminderRow[]) {
  return [
    "Nhắc lịch sắp tới · giờ Việt Nam",
    ...rows.map((row) => {
      const start = local(row.starts_at);
      const end = local(row.ends_at);
      const label = row.kind === "block" ? "Giờ làm" : "Cuộc hẹn";
      return `${label} · ${start.toFormat("dd/MM/yyyy HH:mm")}–${end.toFormat("HH:mm")} · ${clip(row.title, 250)}`;
    }),
  ].join("\n");
}

// Claim before sending: an ambiguous delivery (or a crash) must not produce
// a duplicate on restart. Only an explicit rate-limit rejection is retryable.
export async function sendReminders(
  ctx: Context,
  owner: Owner,
  send: BotApi["send"],
): Promise<number> {
  const claimed = await ctx.tx(async (db) => {
    const [profile] = await db.q<{ reminder_min: number }>(
      "select reminder_min from profiles where user_id=$1",
      [db.userId],
    );
    if (!profile || profile.reminder_min <= 0) return [];
    const rows = await db.q<ReminderRow>(
      `select e.id,e.kind,e.title,e.starts_at,e.ends_at
       from calendar_entries e
       left join tasks t on t.user_id=e.user_id and t.id=e.task_id
       where e.user_id=$1 and e.cancelled_at is null and e.dismissed_at is null
         and e.starts_at>$2 and e.starts_at<=$3
         and (e.kind='event' or (e.kind='block' and t.status='open'))
       order by e.starts_at,e.id`,
      [
        db.userId,
        db.now,
        new Date(
          Date.parse(db.now) + profile.reminder_min * 60000,
        ).toISOString(),
      ],
    );
    if (!rows.length) return [];
    const keys = rows.map((row) =>
      requestKey(owner, `reminder:${row.id}:${row.starts_at}`),
    );
    const claimedRows = await db.q<{ request_id: string }>(
      `insert into operations(request_id,action,input_hash,result_ids)
       select k.id,'telegram:reminder',k.hash,'{}'::jsonb
       from unnest($1::uuid[],$2::text[]) with ordinality as k(id,hash,position)
       where not exists (select 1 from operations o where o.user_id=$3 and o.request_id=k.id)
       order by k.position limit $4
       on conflict(user_id,request_id) do nothing returning request_id`,
      [keys.map((k) => k.id), keys.map((k) => k.hash), db.userId, LIMIT],
    );
    const claimedIds = new Set(claimedRows.map((row) => row.request_id));
    return rows.flatMap((row, index) =>
      claimedIds.has(keys[index].id)
        ? [{ ...row, requestId: keys[index].id }]
        : [],
    );
  });
  if (!claimed.length) return 0;

  try {
    await send(owner.chatId, { text: render(claimed) });
  } catch (error) {
    if (error instanceof TelegramError && error.status === 429) {
      await ctx.tx((db) =>
        db.q(
          `delete from operations where user_id=$1 and action='telegram:reminder'
          and request_id=any($2::uuid[])`,
          [db.userId, claimed.map((row) => row.requestId)],
        ),
      );
    }
    throw error;
  }
  return claimed.length;
}
