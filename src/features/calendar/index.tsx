"use client";

import { useState } from "react";
import { DateTime } from "luxon";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock3,
  LockKeyhole,
  LockKeyholeOpen,
  Plus,
} from "lucide-react";
import { ZONE, type Entry, type UI } from "@/domain/model";
import styles from "./calendar.module.css";

export { ActionForm } from "./ActionForm";

const modes = ["Chưa xếp", "Quá hạn", "Đã xếp", "Đã xong", "Đã hủy"] as const;

function TaskList({ ui, blocks }: { ui: UI; blocks: Map<string, Entry> }) {
  const [filter, setFilter] = useState<(typeof modes)[number]>("Chưa xếp");
  const now = Date.parse(ui.data.now);
  const items = ui.data.tasks
    .filter((task) => {
      switch (filter) {
        case "Đã xong":
          return task.status === "done";
        case "Đã hủy":
          return task.status === "cancelled";
        case "Quá hạn":
          return (
            task.status === "open" &&
            task.due_at &&
            Date.parse(task.due_at) < now
          );
        case "Đã xếp":
          return task.status === "open" && blocks.has(task.id);
        case "Chưa xếp":
          return task.status === "open" && !blocks.has(task.id);
      }
    })
    .sort(
      (a, b) =>
        (a.due_at ? Date.parse(a.due_at) : Infinity) -
          (b.due_at ? Date.parse(b.due_at) : Infinity) ||
        a.priority - b.priority,
    );
  return (
    <section className="card stack" aria-label="Danh sách việc">
      <div className="between wrap">
        <strong>Việc của tôi</strong>
        <button className="ghost" onClick={() => ui.open({ kind: "task" })}>
          <Plus size={18} /> Thêm việc
        </button>
      </div>
      <div className="row wrap">
        {modes.map((mode) => (
          <button
            key={mode}
            className={filter === mode ? "btn" : "btn secondary"}
            aria-pressed={filter === mode}
            onClick={() => setFilter(mode)}
          >
            {mode}
          </button>
        ))}
      </div>
      {!items.length && (
        <p className="muted small">Chưa có việc trong nhóm này.</p>
      )}
      {items.map((task) => {
        const block = blocks.get(task.id);
        const overdue =
          task.status === "open" &&
          task.due_at &&
          Date.parse(task.due_at) < now;
        return (
          <button
            className={styles.task}
            key={task.id}
            onClick={() => ui.open({ kind: "task", id: task.id })}
          >
            <span>
              <strong>{task.title}</strong>{" "}
              <span className="muted small">
                · {task.duration_min} phút · Ưu tiên {task.priority}
              </span>
            </span>
            {task.due_at && (
              <span className={overdue ? "error small" : "small"}>
                Hạn{" "}
                {DateTime.fromISO(task.due_at, { zone: ZONE }).toFormat(
                  "dd/MM/yyyy HH:mm",
                )}
              </span>
            )}
            {block &&
              task.status === "open" &&
              Date.parse(block.ends_at) <= now && (
                <span className="badge">Đã qua giờ · Cần xem lại</span>
              )}
          </button>
        );
      })}
    </section>
  );
}

function Agenda({
  ui,
  day,
  entries,
  compact,
}: {
  ui: UI;
  day: DateTime;
  entries: Entry[];
  compact: boolean;
}) {
  const next = day.plus({ days: 1 });
  const slots: { start: DateTime; end: DateTime; entry?: Entry }[] = [];
  const busy = entries.map((entry) => ({
    entry,
    start: DateTime.fromISO(entry.starts_at, { zone: ZONE }),
    end: DateTime.fromISO(entry.ends_at, { zone: ZONE }),
  }));
  slots.push(...busy);
  for (const [from, to] of ui.data.profile.work_hours[day.weekday - 1]) {
    let cursor = DateTime.fromISO(`${day.toISODate()}T${from}`, { zone: ZONE });
    const limit = DateTime.fromISO(`${day.toISODate()}T${to}`, { zone: ZONE });
    for (const { start, end } of busy) {
      if (start >= limit) break;
      if (end <= cursor) continue;
      if (cursor < start) slots.push({ start: cursor, end: start });
      cursor = end;
    }
    if (cursor < limit) slots.push({ start: cursor, end: limit });
  }
  slots.sort((a, b) => a.start.toMillis() - b.start.toMillis());
  const today = day.hasSame(
    DateTime.fromISO(ui.data.now, { zone: ZONE }),
    "day",
  );
  return (
    <section className={styles.day}>
      <div className="between">
        <strong className={today ? styles.today : undefined}>
          {day.weekday === 7 ? "CN" : `Thứ ${day.weekday + 1}`} ·{" "}
          {day.toFormat("dd/MM")}
        </strong>
        <button
          className="icon"
          aria-label={`Thêm hẹn ${day.toFormat("dd/MM/yyyy")}`}
          onClick={() =>
            ui.open({
              kind: "event",
              start: day.set({ hour: 9 }).toUTC().toISO()!,
            })
          }
        >
          <Plus size={18} />
        </button>
      </div>
      {slots.length === 0 && <p className="muted small">Không có lịch</p>}
      {slots.map(({ start, end, entry }) => {
        const label = `${start.toFormat(start < day ? "dd/MM HH:mm" : "HH:mm")}–${end.toFormat(end >= next ? "dd/MM HH:mm" : "HH:mm")}`;
        if (!entry)
          return (
            <button
              key={start.toMillis()}
              className={styles.free}
              onClick={() =>
                ui.open({
                  kind: "event",
                  start: start.toUTC().toISO()!,
                  text: end.toUTC().toISO()!,
                })
              }
            >
              <span>{label}</span>
              <span className="row">
                <Plus size={15} /> Rảnh
              </span>
            </button>
          );
        const Icon =
          entry.kind === "event"
            ? CalendarDays
            : entry.locked
              ? LockKeyhole
              : LockKeyholeOpen;
        return (
          <button
            key={entry.id}
            className={`${styles.slot} ${entry.kind === "event" ? styles.fixed : ""}`}
            onClick={() =>
              ui.open(
                entry.task_id
                  ? { kind: "task", id: entry.task_id }
                  : { kind: "event", id: entry.id },
              )
            }
          >
            <span className="small">{label}</span>
            <strong>{entry.title}</strong>
            <span className="row small">
              <Icon size={16} />
              {entry.kind === "event"
                ? "Cố định"
                : entry.locked
                  ? "Đã khóa"
                  : "Có thể dời"}
            </span>
          </button>
        );
      })}
      {!compact && (
        <button
          className="ghost"
          onClick={() =>
            ui.open({
              kind: "event",
              start: day.set({ hour: 9 }).toUTC().toISO()!,
            })
          }
        >
          <Clock3 size={18} /> Chọn giờ khác
        </button>
      )}
    </section>
  );
}

export function Calendar({ ui }: { ui: UI }) {
  const today = DateTime.fromISO(ui.data.now, { zone: ZONE }).startOf("day");
  const [date, setDate] = useState<string | null>(null);
  const [week, setWeek] = useState(false);
  const selected = date ? DateTime.fromISO(date, { zone: ZONE }) : today;
  const first = week ? selected.startOf("week") : selected;
  const count = week ? 7 : 1;
  const last = first.plus({ days: count });
  const blocks = new Map<string, Entry>();
  const events = ui.data.entries
    .filter((entry) => {
      if (entry.cancelled_at) return false;
      if (entry.task_id) blocks.set(entry.task_id, entry);
      return (
        Date.parse(entry.starts_at) < last.toMillis() &&
        Date.parse(entry.ends_at) > first.toMillis()
      );
    })
    .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
  return (
    <div className="stack">
      <div className="row between wrap">
        <div className="tabs">
          {["Ngày", "Tuần"].map((label, i) => (
            <button
              key={label}
              className={week === !!i ? "active" : ""}
              aria-pressed={week === !!i}
              onClick={() => setWeek(!!i)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="row wrap">
          <button
            className="btn secondary"
            onClick={() => ui.open({ kind: "quick" })}
          >
            Nhập nhanh
          </button>
          <button
            className="btn"
            onClick={() =>
              ui.open({
                kind: "event",
                start: selected.equals(today)
                  ? undefined
                  : selected.set({ hour: 9 }).toUTC().toISO()!,
              })
            }
          >
            <Plus size={18} /> Thêm sự kiện
          </button>
        </div>
      </div>
      <div className={`card stack ${styles.frame}`}>
        <div className="between wrap row">
          <div className="row wrap">
            <button
              className="icon"
              aria-label={week ? "Tuần trước" : "Ngày trước"}
              onClick={() =>
                setDate(selected.minus({ days: count }).toISODate())
              }
            >
              <ChevronLeft size={18} />
            </button>
            <input
              aria-label="Xem ngày"
              type="date"
              className={styles.date}
              value={selected.toISODate()!}
              onChange={(e) => {
                if (e.target.value) setDate(e.target.value);
              }}
            />
            <button
              className="icon"
              aria-label={week ? "Tuần sau" : "Ngày sau"}
              onClick={() =>
                setDate(selected.plus({ days: count }).toISODate())
              }
            >
              <ChevronRight size={18} />
            </button>
            <button className="ghost" onClick={() => setDate(null)}>
              Hôm nay
            </button>
          </div>
          <span className="muted small">
            Giờ Việt Nam · Chọn khoảng rảnh để thêm hẹn
          </span>
        </div>
        <div className={week ? styles.week : undefined}>
          {Array.from({ length: count }, (_, i) => {
            const day = first.plus({ days: i });
            const until = day.plus({ days: 1 }).toMillis();
            return (
              <Agenda
                key={day.toMillis()}
                day={day}
                ui={ui}
                compact={week}
                entries={events.filter(
                  (e) =>
                    Date.parse(e.starts_at) < until &&
                    Date.parse(e.ends_at) > day.toMillis(),
                )}
              />
            );
          })}
        </div>
      </div>
      <TaskList ui={ui} blocks={blocks} />
    </div>
  );
}
