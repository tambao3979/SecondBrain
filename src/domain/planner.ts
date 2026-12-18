import { DateTime } from "luxon";
import type { Entry, Task, WorkHours } from "./model";

type Slot = Pick<Entry, "starts_at" | "ends_at">;
export type EventDraft = Slot & Pick<Entry, "title" | "note_id">;
export type PlanRequest = {
  taskIds: string[];
  days: 1 | 7;
  mode: "new" | "replan";
  draft?: EventDraft;
};
export type PlanInput = PlanRequest & {
  now: string;
  timezone: string;
  workHours: WorkHours;
  tasks: Task[];
  entries: Entry[];
};

type Change = Slot & { title: string; task_id: string | null; reason: string };
type Move = Change & { task_id: string; entryId: string; from: Slot };
type Plan = {
  additions: Change[];
  moves: Move[];
  conflicts: { entryId: string | null; title: string; reason: string }[];
  unscheduled: {
    task_id: string;
    title: string;
    reason: string;
    from?: Slot;
  }[];
  canApply: boolean;
};
export type Preview = Plan & { previewId: string };

type Span = { start: number; end: number };
const minute = 60_000;
const span = (s: Slot): Span => ({
  start: Date.parse(s.starts_at),
  end: Date.parse(s.ends_at),
});
const overlaps = (a: Span, b: Span) => a.start < b.end && b.start < a.end;
const deadline = (t: Task) => (t.due_at ? Date.parse(t.due_at) : Infinity);
const compareIds = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
export const compareTasks = (a: Task, b: Task) =>
  deadline(a) - deadline(b) ||
  a.priority - b.priority ||
  Date.parse(a.created_at) - Date.parse(b.created_at) ||
  compareIds(a.id, b.id);

export function planRange(now: string, timezone: string, days: 1 | 7) {
  const day = DateTime.fromISO(now, { zone: timezone }).startOf("day");
  return { day, start: day.toMillis(), end: day.plus({ days }).toMillis() };
}

export function inFutureRange(entry: Entry, now: string, range: Span) {
  const { start, end } = span(entry);
  return start > Date.parse(now) && start >= range.start && end <= range.end;
}

function ceilQuarter(ms: number, zone: string) {
  const local = DateTime.fromMillis(ms, { zone });
  const elapsed =
    ((local.minute % 15) * 60 + local.second) * 1000 + local.millisecond;
  return elapsed ? ms + 15 * minute - elapsed : ms;
}

function workWindows(day: DateTime, input: PlanInput) {
  const free: Span[] = [];
  const earliest = ceilQuarter(Date.parse(input.now), input.timezone);
  for (let i = 0; i < input.days; i++) {
    const date = day.plus({ days: i });
    const at = (hm: string) => {
      const [hour, minutes] = hm.split(":").map(Number);
      return date.set({ hour, minute: minutes }).toMillis();
    };
    for (const [a, b] of input.workHours[date.weekday - 1]) {
      const start = Math.max(at(a), earliest);
      const end = at(b);
      if (start < end) free.push({ start, end });
    }
  }
  return free.sort((a, b) => a.start - b.start);
}

// Only mutate local availability. Each reservation may remove, trim or split a window.
function reserve(free: Span[], busy: Span) {
  for (let i = free.length - 1; i >= 0; i--) {
    const gap = free[i];
    if (gap.end <= busy.start) break;
    if (!overlaps(gap, busy)) continue;
    const parts: Span[] = [];
    if (gap.start < busy.start)
      parts.push({ start: gap.start, end: busy.start });
    if (gap.end > busy.end) parts.push({ start: busy.end, end: gap.end });
    free.splice(i, 1, ...parts);
  }
}

function findSlot(free: Span[], task: Task, zone: string, previous?: Entry) {
  const limit = deadline(task);
  const duration = task.duration_min * minute;
  if (previous) {
    const old = span(previous);
    if (
      old.end <= limit &&
      old.end - old.start === duration &&
      free.some((g) => g.start <= old.start && old.end <= g.end)
    )
      return { chosen: old, longest: 0 };
  }
  let longest = 0;
  for (const gap of free) {
    if (gap.start >= limit) break;
    const start = ceilQuarter(gap.start, zone);
    const available = Math.min(gap.end, limit) - start;
    if (available >= duration)
      return { chosen: { start, end: start + duration }, longest };
    longest = Math.max(longest, Math.floor(available / minute));
  }
  return { chosen: null, longest };
}

function reason(
  task: Task,
  longest: number,
  chosen: Span | null,
  zone: string,
) {
  const due = deadline(task);
  const label = task.due_at
    ? DateTime.fromMillis(due, { zone }).toFormat("HH:mm dd/MM")
    : "";
  const needed = `Cần ${task.duration_min} phút liên tục.`;
  if (!chosen)
    return `${needed} Khoảng trống dài nhất ${label ? `trước ${label}` : "trong giờ làm"} là ${longest} phút.`;
  const skipped = longest
    ? ` Trước đó chỉ có tối đa ${longest} phút trống liên tục.`
    : "";
  const slack = label
    ? ` Còn ${Math.floor((due - chosen.end) / minute)} phút trước hạn ${label}.`
    : "";
  return `Đây là khung sớm nhất đủ ${task.duration_min} phút.${skipped}${slack}`;
}

function recordChange(
  plan: Plan,
  task: Task,
  chosen: Span,
  explanation: string,
  previous?: Entry,
) {
  const change = {
    title: task.title,
    task_id: task.id,
    starts_at: new Date(chosen.start).toISOString(),
    ends_at: new Date(chosen.end).toISOString(),
    reason: explanation,
  };
  if (!previous) plan.additions.push(change);
  else if (
    chosen.start !== Date.parse(previous.starts_at) ||
    chosen.end !== Date.parse(previous.ends_at)
  ) {
    const { starts_at, ends_at } = previous;
    plan.moves.push({
      ...change,
      entryId: previous.id,
      from: { starts_at, ends_at },
    });
  }
}

export function planSchedule(input: PlanInput): Plan {
  const { days, mode, draft, timezone, now } = input;
  const range = planRange(now, timezone, days);
  const plan: Plan = {
    additions: [],
    moves: [],
    unscheduled: [],
    conflicts: [],
    canApply: false,
  };
  const selected = new Set(input.taskIds);
  const tasks = input.tasks.filter(
    (t) => selected.has(t.id) && t.status === "open",
  );
  const candidates = new Set(tasks.map((t) => t.id));
  const scheduled = new Set<string>();
  const movable = new Map<string, Entry>();
  const free = workWindows(range.day, input);
  const proposed = draft && span(draft);
  if (
    draft &&
    proposed &&
    (proposed.start < Date.parse(now) ||
      proposed.end > range.end ||
      proposed.start >= proposed.end)
  ) {
    plan.conflicts.push({
      entryId: null,
      title: draft.title,
      reason: "Hẹn phải bắt đầu từ bây giờ và nằm trọn trong phạm vi đã chọn.",
    });
    return plan;
  }
  for (const entry of input.entries) {
    if (entry.cancelled_at) continue;
    const id = entry.task_id;
    if (id) scheduled.add(id);
    if (
      id &&
      entry.kind === "block" &&
      mode === "replan" &&
      candidates.has(id) &&
      !entry.locked &&
      inFutureRange(entry, now, range)
    ) {
      movable.set(id, entry);
      continue;
    }
    const fixed = span(entry);
    if (!overlaps(fixed, range)) continue;
    if (proposed && overlaps(proposed, fixed)) {
      const why =
        entry.kind === "event"
          ? "cuộc hẹn cố định"
          : entry.locked
            ? "giờ làm đã khóa"
            : fixed.start <= Date.parse(now)
              ? "giờ làm đã bắt đầu"
              : "giờ làm ngoài lựa chọn hoặc phạm vi";
      plan.conflicts.push({
        entryId: entry.id,
        title: entry.title,
        reason: `Hẹn mới trùng ${why}.`,
      });
    }
    reserve(free, fixed);
  }
  if (plan.conflicts.length) {
    plan.conflicts.sort((a, b) => compareIds(a.entryId ?? "", b.entryId ?? ""));
    return plan;
  }
  if (draft && proposed) {
    reserve(free, proposed);
    plan.additions.push({
      ...draft,
      task_id: null,
      reason: "Giữ đúng giờ hẹn mới. Các cuộc hẹn đã lưu không thay đổi.",
    });
  }
  tasks.sort(
    (a, b) =>
      Number(movable.has(b.id)) - Number(movable.has(a.id)) ||
      compareTasks(a, b),
  );
  let lostBlock = false;
  for (const task of tasks) {
    const previous = movable.get(task.id);
    if (!previous && scheduled.has(task.id)) continue;
    const { chosen, longest } = findSlot(free, task, timezone, previous);
    const explanation =
      deadline(task) < Date.parse(now)
        ? "Đã quá hạn. Hãy chọn hạn mới."
        : reason(task, longest, chosen, timezone);
    if (!chosen) {
      if (previous) lostBlock = true;
      const from = previous && {
        starts_at: previous.starts_at,
        ends_at: previous.ends_at,
      };
      plan.unscheduled.push({
        task_id: task.id,
        title: task.title,
        reason: explanation,
        from,
      });
      continue;
    }
    reserve(free, chosen);
    recordChange(plan, task, chosen, explanation, previous);
  }
  plan.canApply = !lostBlock && plan.additions.length + plan.moves.length > 0;
  return plan;
}
