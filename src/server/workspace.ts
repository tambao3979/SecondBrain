import { z } from "zod";
import { Problem, type DB, type Body } from "./core";
import type { Profile, Workspace } from "@/domain/model";
import { pendingProposals } from "./telegram/drafts";
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const profileInput = z
  .object({
    version: z.int().positive(),
    work_hours: z.array(z.array(z.tuple([time, time])).max(12)).length(7),
    reminder_min: z.int().min(0).max(1440),
    ai_enabled: z.boolean(),
  })
  .strict();
export async function updateProfile(db: DB, body: Body) {
  const profile = profileInput.parse(body);
  for (const hours of profile.work_hours) {
    hours.sort(([a], [b]) => a.localeCompare(b));
    if (hours.some(([a, b], i) => a >= b || (i > 0 && hours[i - 1][1] > a)))
      throw new Problem(
        400,
        "Giờ kết thúc phải sau giờ bắt đầu và các khoảng không được trùng nhau.",
      );
  }
  const [row] = await db.q<Profile>(
    "update profiles set work_hours=$1::jsonb, reminder_min=$2, ai_enabled=$3 where version=$4 returning *",
    [
      JSON.stringify(profile.work_hours),
      profile.reminder_min,
      profile.ai_enabled,
      profile.version,
    ],
  );
  if (!row) throw new Problem(409, "Cài đặt vừa thay đổi. Hãy tải lại trang.");
  return row;
}
export async function workspace(db: DB, email: string): Promise<Workspace> {
  const { q, now } = db;
  await q(
    "update analysis_runs set status='failed',error_code='timeout' where status='running' and created_at<now()-interval '2 minutes'",
  );
  const mode = process.env.VISION_MODE;
  const [usage] = await q(
    "select count(*) as used, to_regclass('public.telegram_drafts') is not null as has_telegram from operations where action='analysis' and created_at>=date_trunc('day',now(),'Asia/Ho_Chi_Minh')",
  );
  return {
    now,
    email,
    workspaceId: db.userId,
    mode:
      mode === "mock" ||
      (mode === "live" &&
        process.env.OPENAI_API_KEY &&
        process.env.OPENAI_MODEL)
        ? mode
        : "off",
    demo: !!process.env.DEMO_DIR,
    // The web app can still run without the optional Telegram migration.
    proposals: usage.has_telegram
      ? await pendingProposals(db, "workspace")
      : [],
    remaining: Math.max(0, 10 - Number(usage.used)),
    profile: (
      await q<Profile>(
        "select version,timezone,work_hours,reminder_min,ai_enabled from profiles",
      )
    )[0],
    notes: await q(
      "select id,version,created_at,updated_at,title,body_md,source_url,tags,state,pinned,deleted_at from notes order by pinned desc,updated_at desc,id",
    ),
    links: await q("select from_note_id,to_note_id from note_links"),
    tasks: await q("select * from tasks order by updated_at desc,id"),
    entries: await q(
      "select * from calendar_entries where cancelled_at is null order by starts_at",
    ),
    attachments: await q(
      "select id,note_id,mime,byte_size,state,sha256,version,created_at,updated_at from attachments order by created_at",
    ),
    runs: await q(
      "select id,attachment_id,status,result_json,model,error_code,applied_at,version,created_at,updated_at from analysis_runs order by created_at desc,id",
    ),
  };
}
