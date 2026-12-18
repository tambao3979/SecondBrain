import { useState } from "react";
import {
  ArrowRight,
  CalendarCheck2,
  CalendarPlus,
  ChevronRight,
  Check,
  Circle,
  CircleCheck,
  Clock3,
  Flag,
  ImagePlus,
  ListChecks,
  LockKeyhole,
  NotebookPen,
  Plus,
  SunMedium,
  WandSparkles,
  Zap,
} from "lucide-react";
import { clock, local, today } from "@/domain/today";
import type { UI, Task, Entry } from "@/domain/model";
import { api, message } from "./client";
import { Landscape } from "./Landscape";
export function Today({ ui, name }: { ui: UI; name: string }) {
  const { open, data, go } = ui,
    { timeline, next, free, late, missed, done, scheduled, due, cancelled } =
      today(data);
  const date = local(data.now),
    greeting =
      date.hour < 12
        ? "Chào buổi sáng"
        : date.hour < 18
          ? "Chào buổi chiều"
          : "Chào buổi tối";
  const [filter, setFilter] = useState("Chưa xếp"),
    [busy, setBusy] = useState("");
  const tabs: Record<string, Task[]> = {
    "Chưa xếp": free,
    "Đến hạn": due,
    "Đã xếp": scheduled,
    "Đã xong": done,
    "Đã hủy": cancelled,
  };
  const view = (e: Entry) =>
    open(
      e.task_id ? { kind: "task", id: e.task_id } : { kind: "event", id: e.id },
    );
  async function complete(t: Task) {
    if (busy) return;
    setBusy(t.id);
    try {
      await api(
        "tasks/" + t.id,
        {
          requestId: crypto.randomUUID(),
          version: t.version,
          status: t.status === "open" ? "done" : "open",
        },
        "PATCH",
      );
      await ui.refresh();
      ui.toast(t.status === "open" ? "Đã hoàn thành việc." : "Đã mở lại việc.");
    } catch (e) {
      ui.toast(message(e));
    } finally {
      setBusy("");
    }
  }
  function task(t: Task) {
    const past =
      t.due_at && Date.parse(t.due_at) < date.toMillis() && t.status === "open";
    return (
      <div key={t.id} className="taskRow row">
        <button
          disabled={!!busy}
          aria-label={
            (t.status === "open" ? "Hoàn thành " : "Mở lại ") + t.title
          }
          onClick={() => complete(t)}
          className="finish"
        >
          {t.status === "done" ? (
            <CircleCheck size={21} />
          ) : t.status === "cancelled" ? (
            <ArrowRight size={20} />
          ) : (
            <>
              <Circle className="taskCircle" size={21} />
              <Check size={13} />
            </>
          )}
        </button>
        <button
          className="taskText stack"
          onClick={() => open({ kind: "task", id: t.id })}
        >
          <strong>{t.title}</strong>
          <span className="row wrap small muted">
            <span className="row">
              <Clock3 size={14} />
              {t.duration_min} phút
            </span>
            {t.due_at && (
              <span className={past ? "error" : ""}>
                Hạn{" "}
                {local(t.due_at).hasSame(date, "day")
                  ? "hôm nay"
                  : local(t.due_at).toFormat("dd/MM/yyyy")}
                , {clock(t.due_at)}
              </span>
            )}
          </span>
        </button>
        <Flag
          size={16}
          className={"priority p" + t.priority}
          aria-label={"Ưu tiên " + t.priority}
        >
          <title>{"Ưu tiên " + t.priority}</title>
        </Flag>
      </div>
    );
  }
  return (
    <div className="today stack">
      <section className="hero">
        <Landscape />
        <div className="heroText stack">
          <div className="row dayLine">
            <SunMedium size={18} />
            {date
              .toFormat("cccc, dd 'tháng' MM, yyyy")
              .replace(/^./, (s) => s.toLocaleUpperCase("vi"))}
          </div>
          <h1>
            {greeting}, {name}!
          </h1>
          <p>
            {!free.length && !late.length && !missed.length ? (
              "Bạn đã xếp giờ cho mọi việc đang mở."
            ) : (
              <>
                Bạn có <b>{free.length} việc chưa xếp</b>
                {late.length > 0 && (
                  <>
                    {" "}
                    và <b>{late.length} việc quá hạn</b>
                  </>
                )}
                {missed.length > 0 && (
                  <>
                    , <b>{missed.length} việc cần xem lại</b>
                  </>
                )}
                .
              </>
            )}
          </p>
          <button className="btn" onClick={() => open({ kind: "planner" })}>
            <WandSparkles size={17} />
            Xếp lịch hôm nay
          </button>
        </div>
      </section>
      <section className="shortcuts">
        {(
          [
            ["capture", "Ghi nhanh", NotebookPen],
            ["task", "Thêm việc", CircleCheck],
            ["event", "Tạo sự kiện", CalendarPlus],
            ["upload", "Thêm ảnh", ImagePlus],
            ["quick", "Nhập nhanh", Zap],
          ] as const
        ).map(([kind, label, Icon]) => (
          <button className="row" key={kind} onClick={() => open({ kind })}>
            <Icon size={18} />
            {label}
          </button>
        ))}
      </section>
      <div className="columns">
        <section className="card dayList">
          <header className="between">
            <h2 className="row">
              <CalendarCheck2 size={21} />
              Lịch hôm nay
            </h2>
            <button className="ghost" onClick={() => go("calendar")}>
              Xem lịch
              <ArrowRight size={15} />
            </button>
          </header>
          {!timeline.length ? (
            <div className="empty stack">
              <p>Chưa có lịch hẹn hôm nay.</p>
            </div>
          ) : (
            <div className="agenda">
              {timeline.map((e) => {
                const block = e.kind === "block",
                  isNext = e === next;
                return (
                  <button
                    key={e.id}
                    className={
                      "meeting " +
                      (block ? "blockSlot " : "") +
                      (isNext ? "soon" : "")
                    }
                    onClick={() => view(e)}
                  >
                    <span className="times">
                      <b>{clock(e.starts_at)}</b>
                      <small>{clock(e.ends_at)}</small>
                    </span>
                    <span className="axis" />
                    <span className="meetingText">
                      <span className="row between wrap">
                        <strong>{e.title}</strong>
                        {isNext && (
                          <small>
                            {Date.parse(e.starts_at) > date.toMillis()
                              ? "Tiếp theo"
                              : "Đang diễn ra"}
                          </small>
                        )}
                      </span>
                      <span className="small row muted">
                        {block && e.locked && <LockKeyhole size={13} />}
                        {block ? "Giờ làm việc" : "Cuộc hẹn"} ·{" "}
                        {Math.round(
                          (Date.parse(e.ends_at) - Date.parse(e.starts_at)) /
                            60000,
                        )}{" "}
                        phút
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
          <button
            className="ghost addLine"
            onClick={() => open({ kind: "event" })}
          >
            <Plus size={17} />
            Tạo sự kiện
          </button>
        </section>
        <section className="card taskList">
          <header className="between">
            <h2 className="row">
              <ListChecks size={22} />
              Việc cần làm
            </h2>
            <button
              className="icon"
              aria-label="Tạo việc"
              onClick={() => open({ kind: "task" })}
            >
              <Plus size={19} />
            </button>
          </header>
          {late.length > 0 && (
            <div>
              <h3 className="error">Quá hạn · {late.length}</h3>
              {late.map(task)}
            </div>
          )}
          {missed.length > 0 && (
            <>
              <h3>Cần xem lại · {missed.length}</h3>
              {missed.map(task)}
            </>
          )}
          <div className="taskTabs">
            {Object.keys(tabs).map((f) => (
              <button
                key={f}
                onClick={() => setFilter(f)}
                aria-pressed={filter === f}
              >
                {f}
                {f === "Chưa xếp" && <small>{free.length}</small>}
              </button>
            ))}
          </div>
          {tabs[filter].map(task)}
          {!tabs[filter].length && (
            <div className="empty">
              {filter === "Chưa xếp"
                ? "Không có việc nào chưa xếp giờ."
                : "Chưa có việc trong nhóm này."}
            </div>
          )}
          <button
            className="ghost addLine"
            onClick={() => open({ kind: "task" })}
          >
            <Plus size={17} />
            {data.tasks.length ? "Thêm việc" : "Thêm việc đầu tiên"}
          </button>
        </section>
      </div>
      {data.notes.some((n) => !n.deleted_at) && (
        <section className="card recent">
          <header className="between">
            <h2 className="row">
              <NotebookPen size={20} />
              Ghi chú gần đây
            </h2>
            <button className="ghost" onClick={() => go("library")}>
              Vào kho <ArrowRight size={15} />
            </button>
          </header>
          {data.notes
            .filter((n) => !n.deleted_at)
            .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
            .slice(0, 3)
            .map((n) => (
              <button
                className="between"
                key={n.id}
                onClick={() => open({ kind: "note", id: n.id })}
              >
                <strong>{n.title}</strong>
                <ChevronRight size={17} />
              </button>
            ))}
        </section>
      )}
    </div>
  );
}
