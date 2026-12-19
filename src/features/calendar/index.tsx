"use client";

import { useState } from "react";
import { DateTime } from "luxon";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock3,
  CircleCheck,
  ListChecks,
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

function MonthDashboard({
  ui,
  selected,
  onSelect,
}: {
  ui: UI;
  selected: DateTime;
  onSelect: (day: DateTime) => void;
}) {
  const month = selected.startOf("month");
  const gridStart = month.startOf("week");
  const gridEnd = month.endOf("month").endOf("week");
  const now = DateTime.fromISO(ui.data.now, { zone: ZONE });
  const dayStart = (day: DateTime) => day.startOf("day").toMillis();
  const dayEnd = (day: DateTime) => day.plus({ days: 1 }).startOf("day").toMillis();
  const entries = ui.data.entries.filter((entry) => !entry.cancelled_at);
  const tasks = ui.data.tasks.filter((task) => task.status === "open");
  const scheduled = new Set(
    entries.flatMap((entry) => (entry.task_id ? [entry.task_id] : [])),
  );
  const overdue = tasks.filter(
    (task) => task.due_at && Date.parse(task.due_at) < now.toMillis(),
  );
  const unscheduled = tasks.filter((task) => !scheduled.has(task.id));
  const monthEnd = month.plus({ months: 1 });
  const dayEntries = (day: DateTime) =>
    entries.filter((entry) => {
      const start = Date.parse(entry.starts_at);
      const end = Date.parse(entry.ends_at);
      return start < dayEnd(day) && end > dayStart(day);
    });
  const monthEntries = entries.filter((entry) => {
    const start = Date.parse(entry.starts_at);
    const end = Date.parse(entry.ends_at);
    return start < monthEnd.toMillis() && end > month.toMillis();
  });
  const busiest = Array.from(
    { length: month.daysInMonth ?? 0 },
    (_, index): { day: DateTime; count: number } => {
      const day = month.set({ day: index + 1 });
      return { day, count: dayEntries(day).length };
    },
  ).sort((a, b) => b.count - a.count)[0] ?? { day: month, count: 0 };
  const days = Math.round(gridEnd.diff(gridStart, "days").days) + 1;
  const labels = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];
  const attention = overdue.length + unscheduled.length;
  const monthLabel = month.toFormat("MM/yyyy");
  return (
    <section className={styles.dashboard} aria-label="Dashboard lịch tháng">
      <div className={styles.stats}>
        <div className={styles.stat}>
          <CalendarDays size={18} />
          <strong>{monthEntries.length}</strong>
          <span>Sự kiện tháng này</span>
        </div>
        <div className={styles.stat}>
          <CircleCheck size={18} />
          <strong>{tasks.length}</strong>
          <span>Việc đang mở</span>
        </div>
        <button
          className={styles.statButton}
          onClick={() => onSelect(busiest?.day ?? selected)}
        >
          <Clock3 size={18} />
          <strong>{busiest?.count ?? 0}</strong>
          <span>
            {busiest?.count
              ? `Bận nhất · ${busiest.day.toFormat("dd/MM")}`
              : "Ngày bận nhất"}
          </span>
        </button>
        <button
          className={styles.statButton}
          onClick={() => ui.open({ kind: "planner" })}
        >
          <ListChecks size={18} />
          <strong>{attention}</strong>
          <span>
            {overdue.length} quá hạn · {unscheduled.length} chưa xếp
          </span>
        </button>
      </div>
      <div
        className={styles.monthGrid}
        role="grid"
        aria-label={`Lịch tháng ${monthLabel}`}
      >
        {labels.map((label) => (
          <strong className={styles.weekday} role="columnheader" key={label}>
            {label}
          </strong>
        ))}
        {Array.from({ length: days }, (_, index) => {
          const day = gridStart.plus({ days: index });
          const list = dayEntries(day);
          const current = day.hasSame(now, "day");
          const active = day.hasSame(selected, "day");
          return (
            <button
              key={day.toISODate()}
              role="gridcell"
              aria-label={`${day.toFormat("dd/MM/yyyy")}, ${list.length} mục`}
              className={`${styles.monthDay} ${
                day.month !== month.month || day.year !== month.year
                  ? styles.outside
                  : ""
              } ${current ? styles.current : ""} ${active ? styles.selected : ""}`}
              onClick={() => onSelect(day)}
            >
              <span className={styles.dayNumber}>{day.day}</span>
              <span className={styles.dayItems}>
                {list.slice(0, 3).map((entry) => (
                  <span
                    key={entry.id}
                    className={
                      entry.kind === "event"
                        ? styles.eventDot
                        : styles.taskDot
                    }
                    title={entry.title}
                  >
                    {entry.title}
                  </span>
                ))}
              </span>
              {list.length > 3 && <small>+{list.length - 3} mục</small>}
            </button>
          );
        })}
      </div>
      <div className={styles.monthHint}>
        <span className={styles.eventLegend}>Sự kiện</span>
        <span className={styles.taskLegend}>Việc đã xếp</span>
        <span className="muted">Chọn một ngày để xem chi tiết</span>
      </div>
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
  const [month, setMonth] = useState(true);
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
          {["Tháng", "Ngày", "Tuần"].map((label) => (
            <button
              key={label}
              className={
                (month
                  ? label === "Tháng"
                  : week
                    ? label === "Tuần"
                    : label === "Ngày")
                  ? "active"
                  : ""
              }
              aria-pressed={
                month ? label === "Tháng" : week ? label === "Tuần" : label === "Ngày"
              }
              onClick={() => {
                setMonth(label === "Tháng");
                setWeek(label === "Tuần");
              }}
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
      {month ? (
        <>
          <div className="between wrap">
            <div className="row wrap">
              <button className="icon" aria-label="Tháng trước" onClick={() => setDate(selected.minus({ months: 1 }).toISODate())}>
                <ChevronLeft size={18} />
              </button>
              <strong className={styles.monthTitle}>Tháng {selected.toFormat("MM/yyyy")}</strong>
              <button className="icon" aria-label="Tháng sau" onClick={() => setDate(selected.plus({ months: 1 }).toISODate())}>
                <ChevronRight size={18} />
              </button>
              <button className="ghost" onClick={() => setDate(null)}>Tháng này</button>
            </div>
            <span className="muted small">Giờ Việt Nam · Chọn một ngày để xem chi tiết</span>
          </div>
          <MonthDashboard ui={ui} selected={selected} onSelect={(day) => { setDate(day.toISODate()); setMonth(false); setWeek(false); }} />
        </>
      ) : <div className={`card stack ${styles.frame}`}>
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
      </div>}
      <TaskList ui={ui} blocks={blocks} />
    </div>
  );
}
