"use client";

import { useRef, useState, type FormEvent } from "react";
import { DateTime } from "luxon";
import { FileText, LockKeyhole, LockKeyholeOpen } from "lucide-react";
import {
  ZONE,
  type Panel,
  type UI,
  type Entry,
  type Task,
} from "@/domain/model";
import { parseQuickInput } from "@/domain/quick-input";
import { api, ApiError, message } from "@/features/client";
import { Planner } from "@/features/planner";
import styles from "./calendar.module.css";

type ActionPanel = Extract<Panel, { kind: "task" | "event" | "quick" }>;
type Draft = {
  title: string;
  starts_at: string;
  ends_at: string;
  note_id: string | null;
};
type Kind = "note" | "task" | "event";
const localFormat = "yyyy-MM-dd'T'HH:mm";
const local = (value: string) => DateTime.fromISO(value, { zone: ZONE });
const absolute = (value: string) => local(value).toUTC().toISO();

export function ActionForm({ ui, panel }: { ui: UI; panel: ActionPanel }) {
  const entry =
    panel.kind === "event" && panel.id
      ? ui.data.entries.find((e) => e.id === panel.id)
      : undefined;
  const taskId = panel.kind === "task" ? panel.id : entry?.task_id;
  const task = taskId ? ui.data.tasks.find((t) => t.id === taskId) : undefined;
  const block = task
    ? ui.data.entries.find((e) => e.task_id === task.id && !e.cancelled_at)
    : undefined;
  const event = entry?.kind === "event" ? entry : undefined;
  if (panel.id && !event && !task)
    return (
      <p role="alert" className="error">
        Không còn tìm thấy mục này.
      </p>
    );
  return (
    <Editor
      key={JSON.stringify(panel)}
      ui={ui}
      panel={panel}
      savedTask={task}
      savedEvent={event}
      savedBlock={block}
    />
  );
}

function Editor({
  ui,
  panel,
  savedTask,
  savedEvent,
  savedBlock,
}: {
  ui: UI;
  panel: ActionPanel;
  savedTask?: Task;
  savedEvent?: Entry;
  savedBlock?: Entry;
}) {
  // Keep the versions paired with the editable values, even if another tab refreshes the workspace.
  const [{ task, event, block, now }] = useState(() => ({
    task: savedTask,
    event: savedEvent,
    block: savedBlock,
    now: ui.data.now,
  }));
  const quick = panel.kind === "quick";
  const [text, setText] = useState(quick ? (panel.text ?? "") : "");
  const [preview, setPreview] = useState(() =>
    parseQuickInput(text, now, ZONE),
  );
  const [skipDue, setSkipDue] = useState(false);
  const needsDue = quick && preview.kind === "task" && !skipDue;
  const [kind, setKind] = useState<Kind>(
    task ? "task" : panel.kind === "quick" ? preview.kind : panel.kind,
  );
  const [title, setTitle] = useState(
    task?.title ?? event?.title ?? panel.title ?? preview.title,
  );
  const [content, setContent] = useState(text);
  const [noteId, setNoteId] = useState(
    task?.note_id ?? event?.note_id ?? panel.noteId ?? "",
  );
  const source = noteId
    ? ui.data.notes.find((n) => n.id === noteId)
    : undefined;
  const [priority, setPriority] = useState(task?.priority ?? 2);
  const [duration, setDuration] = useState(
    String(task?.duration_min ?? preview.duration_min ?? 30),
  );
  const [due, setDue] = useState(() =>
    task?.due_at
      ? local(task.due_at).toFormat(localFormat)
      : preview.due_at
        ? local(preview.due_at).toFormat(localFormat)
        : "",
  );
  const [start, setStart] = useState(() => {
    if (quick)
      return preview.starts_at
        ? local(preview.starts_at).toFormat(localFormat)
        : "";
    const initial = event?.starts_at ?? panel.start;
    return (
      initial ? local(initial) : local(now).startOf("hour").plus({ hours: 1 })
    ).toFormat(localFormat);
  });
  const [end, setEnd] = useState(() => {
    if (quick)
      return preview.ends_at
        ? local(preview.ends_at).toFormat(localFormat)
        : "";
    if (event) return local(event.ends_at).toFormat(localFormat);
    const limit = panel.start && panel.text ? local(panel.text) : undefined;
    const proposed = local(start).plus({ minutes: 30 });
    return (limit && limit < proposed ? limit : proposed).toFormat(localFormat);
  });
  const [blockStart, setBlockStart] = useState(() =>
    block ? local(block.starts_at).toFormat(localFormat) : start,
  );
  const [locked, setLocked] = useState(block?.locked ?? true);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [plan, setPlan] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = useRef<{ key: string; id: string; running: boolean } | null>(
    null,
  );
  const durationChanged = task && Number(duration) !== task.duration_min;
  const badDue = block && due && local(due) < local(block.ends_at);
  const conflict = block && (durationChanged || badDue);
  const blockEnd =
    task && blockStart
      ? local(blockStart).plus({ minutes: task.duration_min })
      : null;
  const blockDirty =
    task &&
    (task.title !== title ||
      durationChanged ||
      (task.due_at ? local(task.due_at).toFormat(localFormat) : "") !== due ||
      task.priority !== priority ||
      (task.note_id ?? "") !== noteId);

  function updateText(value: string) {
    const parsed = parseQuickInput(value, now, ZONE);
    setText(value);
    setPreview(parsed);
    setSkipDue(false);
    setContent(value);
    setKind(parsed.kind);
    setTitle(parsed.title);
    setDuration(String(parsed.kind === "task" ? parsed.duration_min : 30));
    setDue(parsed.due_at ? local(parsed.due_at).toFormat(localFormat) : "");
    setStart(
      parsed.starts_at ? local(parsed.starts_at).toFormat(localFormat) : "",
    );
    setEnd(parsed.ends_at ? local(parsed.ends_at).toFormat(localFormat) : "");
  }

  async function save(
    path: string,
    body: object,
    success: string,
    proposed?: Draft,
  ) {
    if (pending.current?.running) return;
    const key = JSON.stringify([path, body]);
    const id =
      pending.current?.key === key ? pending.current.id : crypto.randomUUID();
    pending.current = { key, id, running: true };
    setBusy(true);
    setError("");
    setDraft(null);
    try {
      await api(
        path,
        { ...body, requestId: id },
        path.includes("/") ? "PATCH" : "POST",
      );
      await ui.refresh();
      ui.toast(success);
      ui.open(null);
    } catch (reason) {
      setError(message(reason));
      if (proposed && reason instanceof ApiError && reason.code === "overlap")
        setDraft(proposed);
    } finally {
      pending.current.running = false;
      setBusy(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (kind === "note") {
      if (!content.trim()) return setError("Nhập nội dung ghi chú.");
      return void save("notes", { body_md: content }, "Đã lưu ghi chú.");
    }
    const base = { title: title.trim(), note_id: noteId || null };
    if (!base.title) return setError("Vui lòng nhập tiêu đề.");
    if (kind === "task") {
      if ((due && !absolute(due)) || (needsDue && !due))
        return setError("Chọn đủ ngày và giờ cho hạn.");
      if (
        conflict &&
        !window.confirm("Gỡ giờ đã xếp và lưu thay đổi cho việc này?")
      )
        return;
      void save(
        task ? `tasks/${task.id}` : "tasks",
        {
          ...base,
          duration_min: Number(duration),
          priority,
          due_at: due ? absolute(due) : null,
          ...(task && { version: task.version }),
          ...(conflict &&
            block && {
              remove_block: { id: block.id, version: block.version },
            }),
        },
        "Đã lưu việc.",
      );
      return;
    }
    const starts_at = absolute(start),
      ends_at = absolute(end);
    if (!starts_at || !ends_at || ends_at <= starts_at)
      return setError("Chọn ngày giờ kết thúc sau ngày giờ bắt đầu.");
    const appointment = { ...base, starts_at, ends_at };
    void save(
      event ? `calendar/${event.id}` : "calendar",
      { ...appointment, ...(event && { version: event.version }) },
      "Đã lưu sự kiện.",
      event ? undefined : appointment,
    );
  }

  function status(next: Task["status"]) {
    if (!task) return;
    if (
      next === "cancelled" &&
      !window.confirm("Hủy việc này và giải phóng giờ làm chưa kết thúc?")
    )
      return;
    void save(
      `tasks/${task.id}`,
      { status: next, version: task.version },
      next === "done"
        ? "Đã hoàn thành việc."
        : next === "open"
          ? "Đã mở lại việc."
          : "Đã hủy việc.",
    );
  }
  function cancel(entry: Entry) {
    if (
      !window.confirm(
        entry.task_id ? "Gỡ giờ làm và giữ lại việc?" : "Hủy sự kiện này?",
      )
    )
      return;
    void save(
      `calendar/${entry.id}`,
      { version: entry.version, cancel: true },
      entry.task_id ? "Đã gỡ giờ làm." : "Đã hủy sự kiện.",
    );
  }
  function schedule() {
    if (!task || !blockEnd?.isValid || !blockStart)
      return setError("Chọn ngày và giờ bắt đầu làm việc.");
    if (
      block &&
      local(block.ends_at) <= local(now) &&
      local(block.starts_at).toFormat(localFormat) !== blockStart &&
      !window.confirm(
        "Giờ làm này đã qua. Thay giờ cũ bằng giờ mới cho việc đang mở?",
      )
    )
      return;
    void save(
      block ? `calendar/${block.id}` : "calendar",
      {
        starts_at: absolute(blockStart),
        ends_at: blockEnd.toUTC().toISO(),
        locked,
        ...(block ? { version: block.version } : { task_id: task.id }),
      },
      "Đã lưu giờ làm.",
    );
  }

  if (plan && draft)
    return (
      <div className="stack">
        <button className="ghost" onClick={() => setPlan(false)}>
          Quay lại chỉnh sự kiện
        </button>
        <Planner ui={ui} draft={draft} />
      </div>
    );
  const incomplete = kind === "task" ? needsDue && !due : !start || !end;
  const questions = !incomplete
    ? ""
    : preview.missing.includes("date")
      ? "Bổ sung ngày."
      : kind === "task"
        ? "Bổ sung giờ hết hạn."
        : "Chọn giờ bắt đầu và kết thúc.";
  return (
    <fieldset
      disabled={busy}
      className={`stack ${styles.editor}`}
      onChange={() => {
        setError("");
        setDraft(null);
      }}
    >
      <form className="stack" onSubmit={submit}>
        {quick && (
          <>
            <label className="field">
              Nhập câu tiếng Việt
              <textarea
                data-testid="quick-text"
                rows={2}
                placeholder="Họp với An mai 9h-10h"
                value={text}
                onChange={(e) => updateText(e.target.value)}
              />
            </label>
            <div className="between wrap row">
              <strong>Xem trước</strong>
              <div className="tabs">
                {(["note", "task", "event"] as const).map((type) => (
                  <button
                    key={type}
                    type="button"
                    aria-pressed={kind === type}
                    className={kind === type ? "active" : ""}
                    onClick={() => {
                      setKind(type);
                      setError("");
                      setDraft(null);
                    }}
                  >
                    {type === "note"
                      ? "Ghi nhanh"
                      : type === "task"
                        ? "Việc"
                        : "Sự kiện"}
                  </button>
                ))}
              </div>
            </div>
            {kind === preview.kind &&
              kind !== "note" &&
              (incomplete ||
                (start && end && start >= end) ||
                preview.missing.includes("duration")) &&
              (preview.warnings.length > 0 || questions) && (
                <div role="status" className={styles.hint}>
                  {preview.date && (
                    <p>Ngày {local(preview.date).toFormat("dd/MM/yyyy")}</p>
                  )}
                  {!preview.date && preview.startTime && (
                    <p>
                      Giờ đã nhập: {preview.startTime}
                      {preview.endTime && ` – ${preview.endTime}`}
                    </p>
                  )}
                  {preview.warnings.map((warning) => (
                    <p key={warning}>{warning}</p>
                  ))}
                  {questions && <p>{questions}</p>}
                </div>
              )}
          </>
        )}
        {kind === "note" ? (
          <label className="field">
            Nội dung ghi chú
            <textarea
              rows={5}
              data-testid="action-note"
              required
              value={content}
              onChange={(e) => setContent(e.target.value)}
            />
          </label>
        ) : (
          <>
            <label className="field">
              {kind === "task" ? "Tên việc" : "Tên sự kiện"}
              <input
                data-testid="action-title"
                required
                maxLength={250}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            {kind === "task" ? (
              <>
                <div className={styles.pair}>
                  <label className="field">
                    Thời lượng (phút)
                    <input
                      type="number"
                      min={15}
                      max={480}
                      step={15}
                      data-testid="action-duration"
                      required
                      value={duration}
                      onChange={(e) => setDuration(e.target.value)}
                    />
                  </label>
                  <label className="field">
                    Ưu tiên
                    <select
                      value={priority}
                      onChange={(e) => setPriority(Number(e.target.value))}
                    >
                      <option value={1}>1 · Cao</option>
                      <option value={2}>2 · Vừa</option>
                      <option value={3}>3 · Thấp</option>
                    </select>
                  </label>
                </div>
                <label className="field">
                  Hạn hoàn thành {!needsDue && "(tùy chọn)"}
                  <input
                    type="datetime-local"
                    data-testid="action-due"
                    required={needsDue}
                    value={due}
                    onChange={(e) => setDue(e.target.value)}
                  />
                </label>
                {(due || needsDue) && (
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => {
                      setDue("");
                      setSkipDue(true);
                      setError("");
                    }}
                  >
                    Bỏ hạn
                  </button>
                )}
                <span className="muted small">
                  Giờ Việt Nam · Đặt hạn không chiếm giờ trên lịch.
                </span>
                {conflict && (
                  <p className="error" role="alert">
                    {durationChanged
                      ? "Thời lượng mới không khớp giờ đã xếp."
                      : "Hạn mới sớm hơn giờ kết thúc đã xếp."}{" "}
                    Sửa lại, chọn giờ khác hoặc xác nhận gỡ giờ cũ khi lưu.
                  </p>
                )}
              </>
            ) : (
              <>
                <label className="field">
                  Bắt đầu
                  <input
                    data-testid="action-start"
                    type="datetime-local"
                    required
                    value={start}
                    onChange={(e) => {
                      const value = e.target.value;
                      if (value && start && end && local(end) > local(start))
                        setEnd(
                          local(value)
                            .plus(local(end).diff(local(start)))
                            .toFormat(localFormat),
                        );
                      setStart(value);
                    }}
                  />
                </label>
                <label className="field">
                  Kết thúc
                  <input
                    data-testid="action-end"
                    type="datetime-local"
                    required
                    value={end}
                    onChange={(e) => setEnd(e.target.value)}
                  />
                </label>
                <span className="muted small">
                  Giờ Việt Nam · Cuộc hẹn cố định
                </span>
              </>
            )}
            <label className="field">
              Ghi chú nguồn
              <select
                value={noteId}
                onChange={(e) => setNoteId(e.target.value)}
              >
                <option value="">Không gắn ghi chú</option>
                {ui.data.notes
                  .filter((n) => !n.deleted_at || n.id === noteId)
                  .map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.title || n.body_md.slice(0, 60) || "Không tên"}
                      {n.deleted_at ? " (thùng rác)" : ""}
                    </option>
                  ))}
              </select>
            </label>
            {source && !source.deleted_at && (
              <button
                type="button"
                data-testid="open-source"
                className="ghost"
                onClick={() => ui.open({ kind: "note", id: source.id })}
              >
                <FileText size={18} /> Mở ghi chú nguồn
              </button>
            )}
          </>
        )}
        <div className="row wrap">
          <button type="submit" data-testid="action-save" className="btn">
            {busy ? "Đang lưu…" : conflict ? "Gỡ giờ cũ và lưu" : "Lưu"}
          </button>
          {event && (
            <button
              type="button"
              className="btn secondary"
              onClick={() => cancel(event)}
            >
              Hủy sự kiện
            </button>
          )}
          {task && (
            <>
              <button
                type="button"
                className="btn secondary"
                disabled={!!blockDirty}
                onClick={() => status(task.status === "open" ? "done" : "open")}
              >
                {task.status === "open" ? "Hoàn thành" : "Mở lại"}
              </button>
              {task.status === "open" && (
                <button
                  type="button"
                  className="ghost"
                  disabled={!!blockDirty}
                  onClick={() => status("cancelled")}
                >
                  Hủy việc
                </button>
              )}
            </>
          )}
        </div>
      </form>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {draft && (
        <button className="btn secondary" onClick={() => setPlan(true)}>
          Thử xếp lại
        </button>
      )}
      {task && (
        <section className={`stack ${styles.schedule}`}>
          <div className="between wrap">
            <strong>Giờ làm</strong>
            <span className="badge">
              {task.status === "open"
                ? "Đang mở"
                : task.status === "done"
                  ? "Đã hoàn thành"
                  : "Đã hủy"}
            </span>
          </div>
          {block && (
            <p className="small">
              Đã xếp: {local(block.starts_at).toFormat("dd/MM/yyyy HH:mm")} –{" "}
              {local(block.ends_at).toFormat("dd/MM/yyyy HH:mm")}
            </p>
          )}
          {task.status === "open" && (
            <>
              {block && local(block.ends_at) <= local(now) && (
                <span className="muted small">
                  Giờ làm đã qua nhưng việc vẫn mở. Hoàn thành, gỡ giờ hoặc chọn
                  giờ mới.
                </span>
              )}
              {blockDirty && (
                <div className="row wrap">
                  <span className="muted small">
                    Lưu hoặc hoàn tác thay đổi của việc trước khi xếp giờ.
                  </span>
                  <button
                    className="ghost"
                    onClick={() => {
                      setTitle(task.title);
                      setPriority(task.priority);
                      setDuration(String(task.duration_min));
                      setDue(
                        task.due_at
                          ? local(task.due_at).toFormat(localFormat)
                          : "",
                      );
                      setNoteId(task.note_id ?? "");
                      setError("");
                    }}
                  >
                    Hoàn tác thay đổi
                  </button>
                </div>
              )}
              <label className="field">
                Bắt đầu làm việc
                <input
                  type="datetime-local"
                  data-testid="block-start"
                  value={blockStart}
                  onChange={(e) => {
                    setBlockStart(e.target.value);
                    setLocked(true);
                  }}
                />
              </label>
              {blockEnd?.isValid && (
                <span className="muted small">
                  Kết thúc {blockEnd.toFormat("dd/MM/yyyy HH:mm")} ·{" "}
                  {task.duration_min} phút
                </span>
              )}
              <label className="row">
                <input
                  type="checkbox"
                  checked={locked}
                  onChange={(e) => setLocked(e.target.checked)}
                />
                {locked ? (
                  <LockKeyhole size={18} />
                ) : (
                  <LockKeyholeOpen size={18} />
                )}{" "}
                Khóa giờ, không tự dời
              </label>
              <div className="row wrap">
                <button
                  data-testid="block-save"
                  className="btn secondary"
                  disabled={!!blockDirty || !blockStart}
                  onClick={schedule}
                >
                  {block ? "Cập nhật giờ" : "Đặt giờ"}
                </button>
                {block ? (
                  <button
                    className="ghost"
                    disabled={!!blockDirty}
                    onClick={() => cancel(block)}
                  >
                    Gỡ giờ làm
                  </button>
                ) : (
                  <button
                    className="ghost"
                    disabled={!!blockDirty}
                    onClick={() =>
                      ui.open({ kind: "planner", taskId: task.id })
                    }
                  >
                    Tự xếp lịch
                  </button>
                )}
              </div>
            </>
          )}
        </section>
      )}
    </fieldset>
  );
}
