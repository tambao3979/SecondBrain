import { DateTime } from "luxon";
import { type Entry, type Workspace, ZONE } from "./model";
export const local = (s: string) =>
  DateTime.fromISO(s, { zone: ZONE }).setLocale("vi");
export const clock = (s: string) => local(s).toFormat("HH:mm");
export function reminders({ entries, tasks, profile, now }: Workspace) {
  const active = new Set(
      tasks.filter((t) => t.status === "open").map((t) => t.id),
    ),
    instant = Date.parse(now);
  return entries.filter((e) => {
    const until = Date.parse(e.starts_at) - instant;
    return (
      !e.dismissed_at &&
      !e.cancelled_at &&
      (!e.task_id || active.has(e.task_id)) &&
      until > 0 &&
      until <= profile.reminder_min * 60000
    );
  });
}
export function today({ entries, tasks, now }: Workspace) {
  const date = local(now),
    start = date.startOf("day").toMillis(),
    end = date.plus({ days: 1 }).startOf("day").toMillis(),
    instant = date.toMillis();
  const active = entries
    .filter((e) => !e.cancelled_at)
    .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
  const byTask = new Map<string, Entry>();
  for (const e of active) if (e.task_id) byTask.set(e.task_id, e);
  const timeline = active.filter(
    (e) => Date.parse(e.starts_at) < end && Date.parse(e.ends_at) > start,
  );
  const open = tasks
    .filter((t) => t.status === "open")
    .sort(
      (a, b) =>
        (a.due_at ? Date.parse(a.due_at) : Infinity) -
          (b.due_at ? Date.parse(b.due_at) : Infinity) ||
        a.priority - b.priority,
    );
  const late = open.filter((t) => t.due_at && Date.parse(t.due_at) < instant);
  const missed = open.filter(
    (t) =>
      !late.includes(t) &&
      byTask.has(t.id) &&
      Date.parse(byTask.get(t.id)!.ends_at) <= instant,
  );
  const free = open.filter((t) => !byTask.has(t.id) && !late.includes(t));
  const due = open.filter(
    (t) =>
      t.due_at && Date.parse(t.due_at) >= instant && Date.parse(t.due_at) < end,
  );
  const done = tasks.filter((t) => t.status === "done");
  return {
    timeline,
    next: timeline.find(
      (e) =>
        Date.parse(e.ends_at) > instant &&
        (!e.task_id || open.some((t) => t.id === e.task_id)),
    ),
    open,
    free,
    late,
    missed,
    due,
    done,
    scheduled: open.filter(
      (t) => byTask.has(t.id) && !missed.includes(t) && !late.includes(t),
    ),
    cancelled: tasks.filter((t) => t.status === "cancelled"),
  };
}
