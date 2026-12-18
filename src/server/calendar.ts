import { DateTime } from "luxon";
import { z } from "zod";
import { ZONE, type Entry, type Task } from "@/domain/model";
import { Problem, type Body, type DB } from "./core";

const id = z.uuid().toLowerCase();
const version = z.number().int().positive();
const title = z
  .string()
  .trim()
  .min(1)
  .max(250)
  .refine((s) => !s.includes("\0"));
const instant = z.iso
  .datetime({ offset: true })
  .refine((value) => {
    const date = DateTime.fromISO(value, { zone: "utc" });
    return (
      date.isValid &&
      date.year > 0 &&
      date.year <= 9999 &&
      !/\.\d{4}/.test(value)
    );
  })
  .transform((value) => new Date(value).toISOString());
const taskFields = z.strictObject({
  title,
  note_id: id.nullable(),
  due_at: instant.nullable(),
  duration_min: z.number().int().min(15).max(480).multipleOf(15),
  priority: z.number().int().min(1).max(3),
  status: z.enum(["open", "done", "cancelled"]),
});
const entryFields = z.strictObject({
  title,
  starts_at: instant,
  ends_at: instant,
  note_id: id.nullable(),
  locked: z.boolean(),
});
const patchTask = taskFields.partial().extend({
  version,
  remove_block: z.strictObject({ id, version }).optional(),
});
const createEntry = entryFields.partial().extend({
  starts_at: instant,
  ends_at: instant,
  task_id: id.nullable().optional(),
  kind: z.enum(["event", "block"]).optional(),
});
const patchEntry = entryFields.partial().extend({ version });
const fieldMessages: Record<string, string> = {
  title: "Nhập tiêu đề từ 1 đến 250 ký tự.",
  duration_min: "Thời lượng từ 15 đến 480 phút, theo bước 15 phút.",
  priority: "Chọn mức ưu tiên từ 1 đến 3.",
  version: "Thiếu phiên bản hợp lệ. Hãy mở lại để tải dữ liệu mới.",
  due_at: "Hạn cần đủ ngày, giờ và múi giờ.",
  status: "Trạng thái việc không hợp lệ.",
};
function parse<S extends z.ZodType>(schema: S, raw: unknown): z.output<S> {
  const result = schema.safeParse(raw);
  if (!result.success) {
    const key = String(result.error.issues[0].path[0]);
    throw new Problem(
      400,
      fieldMessages[key] ??
        "Dữ liệu không hợp lệ. Kiểm tra lại các trường và múi giờ.",
    );
  }
  return result.data;
}
function current<T extends { version: number }>(
  row: T | undefined,
  expected: number,
): T {
  if (!row) throw new Problem(404, "Không tìm thấy mục này.", "not_found");
  if (row.version !== expected)
    throw new Problem(
      409,
      "Mục này đã thay đổi. Hãy mở lại để cập nhật.",
      "stale",
    );
  return row;
}
async function checkSource(
  db: DB,
  note: string | null | undefined,
  previous?: string | null,
) {
  if (!note || note === previous) return;
  const [found] = await db.q(
    "select id from notes where user_id=$1 and id=$2 and deleted_at is null",
    [db.userId, note],
  );
  if (!found)
    throw new Problem(
      404,
      "Không tìm thấy ghi chú nguồn hoặc ghi chú đang ở thùng rác.",
      "note_not_found",
    );
}
async function activeBlock(db: DB, taskId: string) {
  const [block] = await db.q<Entry>(
    `select * from calendar_entries where user_id=$1 and task_id=$2 and cancelled_at is null for update`,
    [db.userId, taskId],
  );
  return block;
}
const stamp = (iso: string) =>
  DateTime.fromISO(iso, { zone: ZONE }).toFormat("dd/MM/yyyy HH:mm");

export async function saveTask(
  db: DB,
  body: Body,
  taskId?: string,
): Promise<Task> {
  if (taskId === undefined) {
    const data = parse(taskFields, {
      duration_min: 30,
      priority: 2,
      due_at: null,
      note_id: null,
      status: "open",
      ...body,
    });
    await checkSource(db, data.note_id);
    const [task] = await db.q<Task>(
      `insert into tasks(title,note_id,duration_min,priority,due_at,status,completed_at)
      values ($1,$2,$3,$4,$5,$6,$7) returning *`,
      [
        data.title,
        data.note_id,
        data.duration_min,
        data.priority,
        data.due_at,
        data.status,
        data.status === "done" ? db.now : null,
      ],
    );
    return task;
  }
  const changes = parse(patchTask, body);
  const [row] = await db.q<Task>(
    "select * from tasks where user_id=$1 and id=$2 for update",
    [db.userId, parse(id, taskId)],
  );
  const old = current(row, changes.version);
  const task = { ...old, ...changes };
  await checkSource(db, task.note_id, old.note_id);
  const block = await activeBlock(db, old.id);
  const removal = changes.remove_block;
  if (
    removal &&
    (!block || removal.id !== block.id || removal.version !== block.version)
  ) {
    throw new Problem(
      409,
      "Giờ làm đã thay đổi. Hãy xem lại trước khi gỡ.",
      "stale",
    );
  }
  if (block) {
    const release =
      task.status !== old.status &&
      ((task.status === "done" &&
        Date.parse(block.starts_at) > Date.parse(db.now)) ||
        (task.status === "cancelled" &&
          Date.parse(block.ends_at) > Date.parse(db.now)));
    if (removal || release) {
      await db.q(
        "update calendar_entries set cancelled_at=$1 where user_id=$2 and id=$3",
        [db.now, db.userId, block.id],
      );
    } else {
      const different = task.duration_min !== old.duration_min;
      if (
        different ||
        (task.due_at && Date.parse(task.due_at) < Date.parse(block.ends_at))
      ) {
        const reason = different
          ? "Thời lượng mới không khớp giờ đã xếp."
          : `Giờ đã xếp kết thúc lúc ${stamp(block.ends_at)}, sau hạn mới.`;
        throw new Problem(
          409,
          `${reason} Sửa lại hoặc xác nhận gỡ giờ cũ.`,
          "block_conflict",
          { block },
        );
      }
      if (task.title !== old.title || task.note_id !== old.note_id) {
        await db.q(
          "update calendar_entries set title=$1,note_id=$2 where user_id=$3 and id=$4",
          [task.title, task.note_id, db.userId, block.id],
        );
      }
    }
  }
  const completed =
    task.status === "done" ? (old.completed_at ?? db.now) : null;
  const [saved] = await db.q<Task>(
    `update tasks set title=$1,note_id=$2,duration_min=$3,priority=$4,due_at=$5,status=$6,completed_at=$7
    where user_id=$8 and id=$9 returning *`,
    [
      task.title,
      task.note_id,
      task.duration_min,
      task.priority,
      task.due_at,
      task.status,
      completed,
      db.userId,
      old.id,
    ],
  );
  return saved;
}

function interval(start: string, end: string) {
  const length = Date.parse(end) - Date.parse(start);
  if (length <= 0)
    throw new Problem(
      400,
      "Giờ kết thúc phải sau giờ bắt đầu.",
      "invalid_interval",
    );
  return length;
}
async function checkFree(db: DB, start: string, end: string, ignore?: string) {
  const conflicts = await db.q<Entry>(
    `select * from calendar_entries where user_id=$1 and cancelled_at is null
    and starts_at<$3 and ends_at>$2 and id is distinct from $4::uuid order by starts_at`,
    [db.userId, start, end, ignore ?? null],
  );
  if (conflicts.length) {
    const names = conflicts
      .map((e) => `“${e.title}” (${stamp(e.starts_at)} – ${stamp(e.ends_at)})`)
      .join("; ");
    throw new Problem(
      409,
      `Trùng lịch với ${names}. Chọn khoảng giờ khác.`,
      "overlap",
      { conflicts },
    );
  }
}
async function editEntry(db: DB, raw: Body, entryId: string) {
  const [row] = await db.q<Entry>(
    `select * from calendar_entries where user_id=$1 and id=$2 and cancelled_at is null for update`,
    [db.userId, parse(id, entryId)],
  );
  const old = current(row, parse(version, raw.version));
  if ("cancel" in raw || "dismiss" in raw) {
    const action = parse(
      z.union([
        z.strictObject({ version, cancel: z.literal(true) }),
        z.strictObject({ version, dismiss: z.literal(true) }),
      ]),
      raw,
    );
    const column = "cancel" in action ? "cancelled_at" : "dismissed_at";
    const [saved] = await db.q<Entry>(
      `update calendar_entries set ${column}=$1 where user_id=$2 and id=$3 returning *`,
      [db.now, db.userId, old.id],
    );
    return { saved };
  }
  const changes = parse(patchEntry, raw);
  if (
    !changes.starts_at &&
    !changes.ends_at &&
    changes.locked === undefined &&
    !changes.title &&
    changes.note_id === undefined
  ) {
    throw new Problem(400, "Chưa chọn thay đổi cho lịch.");
  }
  if (
    old.kind === "block" &&
    (changes.title !== undefined || changes.note_id !== undefined)
  ) {
    throw new Problem(
      400,
      "Hãy sửa tên và ghi chú nguồn trong việc tương ứng.",
      "block_source",
    );
  }
  return {
    old,
    data: {
      ...changes,
      task_id: old.task_id,
      starts_at: changes.starts_at ?? old.starts_at,
      ends_at: changes.ends_at ?? old.ends_at,
    },
  };
}

export async function saveEntry(
  db: DB,
  body: Body,
  entryId?: string,
): Promise<Entry> {
  let old: Entry | undefined;
  let data: z.output<typeof createEntry>;
  if (entryId === undefined) data = parse(createEntry, body);
  else {
    const result = await editEntry(db, body, entryId);
    if (result.data === undefined) return result.saved;
    old = result.old;
    data = result.data;
  }
  const { starts_at: start, ends_at: end, task_id: taskId } = data;
  const duration = interval(start, end);
  const kind = taskId ? "block" : "event";
  if (data.kind && data.kind !== kind)
    throw new Problem(
      400,
      "Chỉ giờ làm mới được gắn với một việc.",
      "invalid_kind",
    );
  const moved =
    !old ||
    Date.parse(old.starts_at) !== Date.parse(start) ||
    Date.parse(old.ends_at) !== Date.parse(end);
  // Events are fixed by kind. The planner only uses locked to protect task blocks.
  const locked = taskId
    ? (data.locked ?? (moved || !!old?.locked))
    : (old?.locked ?? false);
  let name = data.title ?? old?.title;
  let note = data.note_id === undefined ? (old?.note_id ?? null) : data.note_id;
  if (taskId) {
    const [task] = await db.q<Task>(
      "select * from tasks where user_id=$1 and id=$2 for update",
      [db.userId, taskId],
    );
    if (!task) throw new Problem(404, "Không tìm thấy việc.", "task_not_found");
    if (task.status !== "open")
      throw new Problem(
        409,
        "Chỉ có thể xếp giờ cho việc đang mở.",
        "task_closed",
      );
    if (!old && (await activeBlock(db, taskId)))
      throw new Problem(
        409,
        "Việc đã có giờ. Sửa hoặc gỡ giờ cũ trước.",
        "already_scheduled",
      );
    if (task.duration_min * 60000 !== duration)
      throw new Problem(
        400,
        `Cần đúng ${task.duration_min} phút cho việc này.`,
        "block_duration",
      );
    if (task.due_at && Date.parse(task.due_at) < Date.parse(end))
      throw new Problem(
        409,
        `Cần kết thúc trước hoặc đúng hạn ${stamp(task.due_at)}.`,
        "after_due",
      );
    if (note && note !== task.note_id)
      throw new Problem(400, "Nguồn phải khớp với việc.", "block_source");
    name = task.title;
    note = task.note_id;
  } else {
    if (data.locked !== undefined)
      throw new Problem(
        400,
        "Cuộc hẹn luôn cố định. Chỉ có thể khóa giờ làm.",
        "fixed_event",
      );
    await checkSource(db, note, old?.note_id);
  }
  if (!name) throw new Problem(400, fieldMessages.title);
  if (moved) await checkFree(db, start, end, old?.id);
  const values = [name, note, start, end, locked];
  if (old) {
    const [saved] = await db.q<Entry>(
      `update calendar_entries set title=$1,note_id=$2,starts_at=$3,ends_at=$4,locked=$5,
      dismissed_at=case when starts_at<>$3 then null else dismissed_at end where user_id=$6 and id=$7 returning *`,
      [...values, db.userId, old.id],
    );
    return saved;
  }
  const [entry] = await db.q<Entry>(
    `insert into calendar_entries(title,note_id,starts_at,ends_at,locked,kind,task_id)
    values ($1,$2,$3,$4,$5,$6,$7) returning *`,
    [...values, kind, taskId ?? null],
  );
  return entry;
}

export async function calendarApi(
  db: DB,
  path: string,
  method: string,
  body: Body,
): Promise<unknown> {
  if (method === "GET" && path === "calendar") {
    const { from, to } = parse(
      z.strictObject({ from: instant, to: instant }),
      body,
    );
    interval(from, to);
    const entries = await db.q<Entry>(
      `select * from calendar_entries where user_id=$1 and cancelled_at is null
      and ends_at>$2 and starts_at<$3 order by starts_at`,
      [db.userId, from, to],
    );
    return { entries };
  }
  const match = /^(tasks|calendar)(?:\/([^/]+))?$/.exec(path);
  if (match && (match[2] ? method === "PATCH" : method === "POST")) {
    return (match[1] === "tasks" ? saveTask : saveEntry)(db, body, match[2]);
  }
  throw new Problem(404, "Không tìm thấy đường dẫn.", "not_found");
}
