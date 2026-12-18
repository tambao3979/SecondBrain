import { createHash } from "node:crypto";
import { z } from "zod";
import type { Entry, Profile, Task } from "@/domain/model";
import {
  planRange,
  planSchedule,
  type PlanRequest,
  type Preview,
} from "@/domain/planner";
import { Problem, type Body, type DB } from "./core";

const timestamp = z.iso
  .datetime({ offset: true })
  .refine((s) => Number.isFinite(Date.parse(s)))
  .transform((s) => new Date(s).toISOString());
const draftSchema = z
  .strictObject({
    title: z.string().trim().min(1).max(250),
    starts_at: timestamp,
    ends_at: timestamp,
    note_id: z.uuid().nullable(),
  })
  .refine((d) => Date.parse(d.ends_at) > Date.parse(d.starts_at));
const requestSchema = z
  .strictObject({
    days: z.union([z.literal(1), z.literal(7)]),
    mode: z.enum(["new", "replan"]),
    taskIds: z
      .array(z.uuid().toLowerCase())
      .transform((ids) => [...new Set(ids)].sort()),
    draft: draftSchema.optional(),
  })
  .refine((r) => !r.draft || r.mode === "replan");
const applySchema = z.strictObject({
  request: requestSchema,
  previewId: z.string().regex(/^[0-9a-f]{64}$/),
});

function stale(): never {
  throw new Problem(
    409,
    "Dữ liệu hoặc giờ bắt đầu đã thay đổi. Hãy xem trước lại.",
    "stale_plan",
  );
}

async function compute(db: DB, request: PlanRequest, applying: boolean) {
  const [profile] = await db.q<Profile>(
    "select timezone, work_hours, version from profiles where user_id=$1",
    [db.userId],
  );
  const { taskIds, days, draft } = request;
  const tasks = await db.q<Task>(
    "select * from tasks where user_id=$1 and id=any($2::uuid[]) order by id",
    [db.userId, taskIds],
  );
  if (tasks.length !== taskIds.length) {
    if (applying) stale();
    throw new Problem(404, "Không tìm thấy việc đã chọn.", "not_found");
  }
  let noteVersion: number | undefined;
  if (draft?.note_id) {
    const [note] = await db.q<{ version: number }>(
      "select version from notes where user_id=$1 and id=$2 and deleted_at is null",
      [db.userId, draft.note_id],
    );
    if (!note) {
      if (applying) stale();
      throw new Problem(404, "Không tìm thấy ghi chú nguồn.", "not_found");
    }
    noteVersion = note.version;
  }
  // Include every active block of a selected task, even if outside the search horizon.
  const range = planRange(db.now, profile.timezone, days);
  const entries = await db.q<Entry>(
    `select * from calendar_entries
    where user_id=$1 and cancelled_at is null
      and ((starts_at < $3 and ends_at > $2) or task_id=any($4::uuid[])) order by id`,
    [db.userId, new Date(range.start), new Date(range.end), taskIds],
  );
  const plan = planSchedule({
    ...request,
    tasks,
    entries,
    now: db.now,
    timezone: profile.timezone,
    workHours: profile.work_hours,
  });
  // Bind the preview to its inputs and output, not the precise instant it was viewed.
  // Never deserialize changes from the client, even with a matching fingerprint.
  const previewId = createHash("sha256")
    .update(
      JSON.stringify([
        db.userId,
        request,
        range.start,
        profile,
        noteVersion,
        tasks.map((t) => [t.id, t.version]),
        entries.map((e) => [e.id, e.version]),
        plan,
      ]),
    )
    .digest("hex");
  return { tasks, preview: { ...plan, previewId } };
}

async function persist(
  db: DB,
  plan: Preview,
  tasks: Task[],
  request: PlanRequest,
) {
  // Release all moving slots first; two moves can need one another's old slot.
  if (plan.moves.length) {
    const released = await db.q(
      `update calendar_entries set cancelled_at=$2
      where user_id=$1 and kind='block' and not locked and cancelled_at is null
        and starts_at > $2 and id=any($3::uuid[]) returning id`,
      [db.userId, db.now, plan.moves.map((m) => m.entryId)],
    );
    if (released.length !== plan.moves.length) stale();
  }
  const selected = new Map(tasks.map((t) => [t.id, t]));
  const entryIds: string[] = [];
  for (const change of [...plan.additions, ...plan.moves]) {
    const task = change.task_id ? selected.get(change.task_id) : undefined;
    if (change.task_id && task?.status !== "open") stale();
    const [entry] = await db.q<Entry>(
      `insert into calendar_entries
      (user_id,kind,title,starts_at,ends_at,task_id,note_id,locked)
      values ($1,$2,$3,$4,$5,$6,$7,false) returning id`,
      [
        db.userId,
        task ? "block" : "event",
        change.title,
        change.starts_at,
        change.ends_at,
        change.task_id,
        task ? task.note_id : request.draft?.note_id,
      ],
    );
    entryIds.push(entry.id);
  }
  return { entryIds };
}

// dispatch supplies the per-owner transaction and handles idempotent replay.
export async function plannerApi(
  db: DB,
  path: string,
  method: string,
  body: Body,
) {
  if (
    method !== "POST" ||
    (path !== "planner/preview" && path !== "planner/apply")
  ) {
    throw new Problem(404, "Không tìm thấy chức năng xếp lịch.", "not_found");
  }
  if (path === "planner/preview") {
    const { preview } = await compute(db, requestSchema.parse(body), false);
    return preview;
  }
  const { request, previewId } = applySchema.parse(body);
  const { tasks, preview } = await compute(db, request, true);
  if (preview.previewId !== previewId) stale();
  if (!preview.canApply)
    throw new Problem(
      409,
      "Chưa có phương án hợp lệ để áp dụng.",
      "blocked_plan",
    );
  return persist(db, preview, tasks, request);
}
