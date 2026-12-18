import { useState, useRef, useEffect } from "react";
import { api, message } from "@/features/client";
import type { Note, Run, UI } from "@/domain/model";
import {
  needsZoneCheck,
  reviewProblem,
  type Applied,
  type Draft,
  type Picked,
} from "@/domain/vision";
import styles from "./images.module.css";

const labels = {
  title: "Tiêu đề",
  description: "Mô tả",
  text: "Chữ đọc được",
  summary: "Tóm tắt",
};
const fields = Object.keys(labels) as (keyof typeof labels)[];
function initial(d: Draft, applied: boolean): Picked {
  return {
    title: !applied,
    description: !applied && !!d.description,
    text: !applied && !!d.text,
    summary: !applied && !!d.summary,
    tags: d.tags.map(() => !applied),
    decisions: d.decisions.map(() => !applied),
    tasks: d.tasks.map(() => false),
    events: d.events.map(() => false),
  };
}
function replace<T>(items: T[], index: number, value: T) {
  return items.map((old, i) => (index === i ? value : old));
}

type Props = {
  ui: UI;
  note: Note;
  run: Run;
  original: Draft;
  applied: boolean;
  onSaved: (answer: Applied) => void;
};
export function ReviewForm({
  ui,
  note,
  run,
  original,
  applied,
  onSaved,
}: Props) {
  const [edited, setEdited] = useState(original),
    [selected, setSelected] = useState(() => initial(original, applied));
  const [noteVersion, setVersion] = useState(note.version),
    [zoneChecked, setZone] = useState(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [dirty, setDirty] = useState(false);
  const request = useRef<{ input: string; id: string }>({ input: "", id: "" });
  const guard = ui.guard;
  useEffect(() => {
    if (!dirty && !busy) return;
    guard(
      async () =>
        !busy &&
        window.confirm(
          "Rời trang? Các chỉnh sửa chưa xác nhận sẽ mất, bản nháp gốc vẫn được giữ.",
        ),
    );
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      guard(null);
    };
  }, [dirty, busy, guard]);
  const changed = note.version !== noteVersion;
  async function send(action: "confirm" | "dismiss") {
    if (busy) return;
    if (
      action === "dismiss" &&
      !window.confirm("Bỏ bản nháp và các chỉnh sửa? Ảnh vẫn được giữ.")
    )
      return;
    setError("");
    // Ignore unfinished edits on proposals that were subsequently deselected.
    const body = {
      noteVersion,
      edited: {
        ...edited,
        title: selected.title ? edited.title : original.title,
        tags: edited.tags.map((tag, i) =>
          selected.tags[i] ? tag : original.tags[i],
        ),
        decisions: edited.decisions.map((decision, i) =>
          selected.decisions[i] ? decision : original.decisions[i],
        ),
        tasks: edited.tasks.map((task, i) =>
          selected.tasks[i] ? task : original.tasks[i],
        ),
        events: edited.events.map((event, i) =>
          selected.events[i] ? event : original.events[i],
        ),
      },
      selected,
      zoneChecked,
    };
    if (action === "confirm") {
      const issue = reviewProblem(body, original);
      if (issue) {
        setError(issue);
        return;
      }
    }
    const data = action === "confirm" ? body : {};
    const input = action + JSON.stringify(data);
    if (request.current.input !== input)
      request.current = { input, id: crypto.randomUUID() };
    setBusy(true);
    try {
      const answer = await api<Applied>("analysis/" + run.id + "/" + action, {
        requestId: request.current.id,
        ...data,
      });
      setDirty(false);
      if (action === "confirm") onSaved(answer);
      else ui.toast("Đã bỏ bản nháp");
      await ui.refresh();
    } catch (e) {
      setError(message(e));
      try {
        await ui.refresh();
      } catch {
        /* Keep the proposal and local edits for retry. */
      }
    } finally {
      setBusy(false);
    }
  }
  function check(
    group: "tags" | "decisions" | "tasks" | "events",
    i: number,
    label: string,
  ) {
    return (
      <input
        type="checkbox"
        aria-label={"Chọn " + label}
        checked={selected[group][i]}
        onChange={(e) =>
          setSelected({
            ...selected,
            [group]: replace(selected[group], i, e.target.checked),
          })
        }
      />
    );
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void send("confirm");
      }}
      onChange={() => setDirty(true)}
    >
      <fieldset disabled={busy} className="stack">
        <strong>
          Bản nháp ·{" "}
          {run.model === "mock"
            ? "Mô phỏng, không phải kết quả đọc thật"
            : "OpenAI"}
        </strong>
        {(applied || changed) && (
          <div className={styles.warn}>
            {changed
              ? "Ghi chú đã thay đổi. So sánh trước khi lưu."
              : "Ảnh đã duyệt trước đó. Chỉ chọn nội dung mới để tránh trùng."}
            <details open>
              <summary>{note.title}</summary>
              {note.body_md}
              {"\n"}
              {note.tags.join(", ")}
              {ui.data.tasks
                .filter((t) => t.note_id === note.id)
                .map((t) => (
                  <div key={t.id}>Việc: {t.title}</div>
                ))}
              {ui.data.entries
                .filter((e) => e.note_id === note.id)
                .map((e) => (
                  <div key={e.id}>Lịch: {e.title}</div>
                ))}
            </details>
            {changed && (
              <button
                type="button"
                className="btn secondary"
                onClick={() => {
                  setVersion(note.version);
                  setError("");
                }}
              >
                Nối vào phiên bản mới
              </button>
            )}
          </div>
        )}
        {!!original.uncertainties.length && (
          <div className={styles.warn}>
            <strong>Cần kiểm tra</strong>
            {original.uncertainties.map((value, i) => (
              <p key={i}>{value}</p>
            ))}
          </div>
        )}
        <p className="small muted">
          Chỉnh sửa và chọn từng phần muốn thêm vào ghi chú. Việc sẽ chưa được
          xếp giờ.
        </p>
        {fields.map((field) => {
          const props = {
            "aria-label": labels[field],
            disabled: !selected[field],
            required: selected[field],
            value: edited[field],
            maxLength: {
              title: 250,
              text: 20000,
              description: 3000,
              summary: 4000,
            }[field],
          };
          return (
            <div key={field} className="field">
              <label className="row">
                <input
                  type="checkbox"
                  checked={selected[field]}
                  onChange={(e) =>
                    setSelected({ ...selected, [field]: e.target.checked })
                  }
                />
                {labels[field]}
              </label>
              {field === "title" ? (
                <input
                  {...props}
                  onChange={(e) =>
                    setEdited({ ...edited, title: e.target.value })
                  }
                />
              ) : (
                <textarea
                  {...props}
                  rows={field === "text" ? 6 : 3}
                  onChange={(e) =>
                    setEdited({ ...edited, [field]: e.target.value })
                  }
                />
              )}
            </div>
          );
        })}
        {(["tags", "decisions"] as const).map((group) => {
          const name = group === "tags" ? "Thẻ" : "Quyết định";
          return edited[group].length ? (
            <div key={group} className={styles.group}>
              <strong>{name}</strong>
              {edited[group].map((value, i) => (
                <div key={i} className="row">
                  {check(group, i, name + " " + (i + 1))}
                  <input
                    aria-label={name + " " + (i + 1)}
                    value={value}
                    maxLength={group === "tags" ? 40 : 1500}
                    disabled={!selected[group][i]}
                    required
                    onChange={(e) =>
                      setEdited({
                        ...edited,
                        [group]: replace(edited[group], i, e.target.value),
                      })
                    }
                  />
                </div>
              ))}
            </div>
          ) : null;
        })}
        {edited.tasks.map((task, i) => {
          const update = (patch: Partial<typeof task>) =>
            setEdited({
              ...edited,
              tasks: replace(edited.tasks, i, { ...task, ...patch }),
            });
          return (
            <div key={i} className={styles.group}>
              <label className="row">
                {check("tasks", i, "việc: " + original.tasks[i].title)}
                <strong>Việc · {task.title}</strong>
              </label>
              <p className="small muted">Căn cứ: {task.evidence}</p>
              <label className="field">
                Tên việc
                <input
                  maxLength={250}
                  required={selected.tasks[i]}
                  value={task.title}
                  onChange={(e) => update({ title: e.target.value })}
                />
              </label>
              <label className="field">
                Thời lượng (phút)
                <input
                  type="number"
                  min={selected.tasks[i] ? 15 : undefined}
                  max={selected.tasks[i] ? 480 : undefined}
                  step={selected.tasks[i] ? 15 : 1}
                  required={selected.tasks[i]}
                  value={task.durationMin ?? ""}
                  onChange={(e) =>
                    update({
                      durationMin: e.target.value
                        ? Number(e.target.value)
                        : null,
                    })
                  }
                />
              </label>
              <label className="field">
                Hạn · Giờ Việt Nam (UTC+7)
                <input
                  type="datetime-local"
                  value={task.dueLocal ?? ""}
                  onChange={(e) => update({ dueLocal: e.target.value || null })}
                />
              </label>
            </div>
          );
        })}
        {edited.events.map((event, i) => {
          const update = (patch: Partial<typeof event>) =>
            setEdited({
              ...edited,
              events: replace(edited.events, i, { ...event, ...patch }),
            });
          return (
            <div key={i} className={styles.group}>
              <label className="row">
                {check("events", i, "sự kiện: " + original.events[i].title)}
                <strong>Sự kiện · {event.title}</strong>
              </label>
              <p className="small muted">Căn cứ: {event.evidence}</p>
              <label className="field">
                Tên sự kiện
                <input
                  maxLength={250}
                  required={selected.events[i]}
                  value={event.title}
                  onChange={(e) => update({ title: e.target.value })}
                />
              </label>
              <label className="field">
                Bắt đầu · Giờ Việt Nam (UTC+7)
                <input
                  type="datetime-local"
                  required={selected.events[i]}
                  value={event.startLocal ?? ""}
                  onChange={(e) =>
                    update({ startLocal: e.target.value || null })
                  }
                />
              </label>
              <label className="field">
                Kết thúc · Giờ Việt Nam (UTC+7)
                <input
                  type="datetime-local"
                  required={selected.events[i]}
                  value={event.endLocal ?? ""}
                  onChange={(e) => update({ endLocal: e.target.value || null })}
                />
              </label>
            </div>
          );
        })}
        {needsZoneCheck(original) && (
          <label className={styles.warn}>
            <input
              type="checkbox"
              checked={zoneChecked}
              onChange={(e) => setZone(e.target.checked)}
            />{" "}
            Tôi đã kiểm tra và đổi giờ trong ảnh sang giờ Việt Nam.
          </label>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="row wrap">
          <button className="btn" disabled={changed} type="submit">
            {busy ? "Đang lưu…" : "Xác nhận"}
          </button>
          <button
            className="ghost"
            type="button"
            onClick={() => send("dismiss")}
          >
            Bỏ bản nháp
          </button>
        </div>
      </fieldset>
    </form>
  );
}
