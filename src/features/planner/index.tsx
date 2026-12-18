"use client";

import { useState } from "react";
import {
  ArrowRight,
  CalendarPlus,
  Check,
  Clock3,
  LockKeyhole,
  LockKeyholeOpen,
} from "lucide-react";
import { DateTime } from "luxon";
import { ZONE, type Entry, type UI } from "@/domain/model";
import {
  compareTasks,
  inFutureRange,
  planRange,
  type EventDraft,
  type PlanRequest,
  type Preview,
} from "@/domain/planner";
import { api, ApiError, message } from "@/features/client";

type Props = { ui: UI; taskId?: string; draft?: EventDraft };
type Review = { request: PlanRequest; plan: Preview; requestId: string };

function stamp(value: string) {
  return DateTime.fromISO(value, { zone: ZONE }).toFormat("dd/MM · HH:mm");
}

function period(slot: Pick<Entry, "starts_at" | "ends_at">) {
  const a = DateTime.fromISO(slot.starts_at, { zone: ZONE });
  const b = DateTime.fromISO(slot.ends_at, { zone: ZONE });
  return `${stamp(slot.starts_at)}–${a.hasSame(b, "day") ? b.toFormat("HH:mm") : stamp(slot.ends_at)}`;
}

function Results({ plan, ui }: { plan: Preview; ui: UI }) {
  const lost = plan.unscheduled.some((item) => item.from);
  return (
    <section data-testid="planner-result" className="stack" aria-live="polite">
      <div className="between wrap">
        <strong>Phương án đề xuất</strong>
        <span className="small muted">Chưa ghi vào lịch</span>
      </div>
      {plan.conflicts.map(({ entryId, title, reason }) => (
        <div key={entryId} className="error">
          <strong>{title}</strong> · {reason}
        </div>
      ))}
      {plan.canApply && plan.unscheduled.length > 0 && (
        <p className="small">
          Chỉ xếp được một phần. Áp dụng sẽ lưu các thay đổi bên dưới, những
          việc còn lại vẫn chưa có giờ.
        </p>
      )}
      {lost && (
        <p className="error">
          Không thể dời hết giờ làm cũ. Không thay đổi nào được lưu, kể cả hẹn
          mới.
        </p>
      )}
      {!plan.conflicts.length && !plan.unscheduled.length && !plan.canApply && (
        <p className="muted">
          Không có thay đổi. Các giờ đã xếp được giữ nguyên.
        </p>
      )}
      {plan.additions.map((item) => (
        <article
          className="rounded-xl bg-[var(--tint)] p-3"
          key={item.task_id ?? "draft"}
        >
          <div className="row">
            <CalendarPlus size={18} className="shrink-0" />
            <strong>Thêm {item.title}</strong>
          </div>
          <div className="my-1 font-semibold text-[var(--accent)]">
            {period(item)}
          </div>
          <p className="small muted">{item.reason}</p>
        </article>
      ))}
      {plan.moves.map((item) => (
        <article className="rounded-xl bg-[var(--tint)] p-3" key={item.entryId}>
          <strong>Dời {item.title}</strong>
          <div className="row wrap my-1">
            <span className="muted">Từ {period(item.from)}</span>
            <ArrowRight aria-hidden size={16} />
            <strong className="text-[var(--accent)]">Đến {period(item)}</strong>
          </div>
          <p className="small muted">{item.reason}</p>
        </article>
      ))}
      {plan.unscheduled.length > 0 && (
        <>
          <strong>Chưa xếp được · {plan.unscheduled.length}</strong>
          <p className="small muted">
            Chưa tìm được phương án theo quy tắc hiện tại. Hãy chọn ít việc hơn,
            thử thêm ngày, đổi hạn hoặc rút thời lượng.
          </p>
          {plan.unscheduled.map((item) => (
            <article key={item.task_id}>
              <strong>{item.title}</strong>
              {item.from && (
                <div className="small">Giờ cũ: {period(item.from)}</div>
              )}
              <p className="small muted">{item.reason}</p>
              <button
                type="button"
                className="ghost"
                onClick={() => ui.open({ kind: "task", id: item.task_id })}
              >
                Sửa việc
              </button>
            </article>
          ))}
        </>
      )}
    </section>
  );
}

export function Planner({ ui, taskId, draft }: Props) {
  const { tasks, entries, now } = ui.data;
  const active = new Map<string, Entry>();
  for (const e of entries)
    if (e.task_id && !e.cancelled_at) active.set(e.task_id, e);
  const pending = tasks.filter((t) => t.status === "open").sort(compareTasks);
  const [mode, setMode] = useState<PlanRequest["mode"]>(
    draft || (taskId && active.has(taskId)) ? "replan" : "new",
  );
  const [days, setDays] = useState<1 | 7>(() =>
    draft && Date.parse(draft.ends_at) > planRange(now, ZONE, 1).end ? 7 : 1,
  );
  const range = planRange(now, ZONE, days);
  const visible = pending.filter((t) => {
    const entry = active.get(t.id);
    return !entry || (mode === "replan" && inFutureRange(entry, now, range));
  });
  const [selected, setSelected] = useState(() =>
    visible
      .filter((t) => {
        const entry = active.get(t.id);
        if (draft)
          return (
            entry &&
            Date.parse(entry.starts_at) < Date.parse(draft.ends_at) &&
            Date.parse(draft.starts_at) < Date.parse(entry.ends_at)
          );
        return taskId ? taskId === t.id : !entry;
      })
      .map((t) => t.id),
  );
  const chosen = new Set(selected);
  const taskIds = visible
    .filter((t) => chosen.has(t.id) && !active.get(t.id)?.locked)
    .map((t) => t.id);
  const [review, setReview] = useState<Review | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [lockIntent, setLockIntent] = useState<{
    id: string;
    version: number;
    requestId: string;
  } | null>(null);

  const refresh = () => ui.refresh().catch((err) => ui.toast(message(err)));

  async function toggleLock(entry: Entry) {
    const intent =
      lockIntent?.id === entry.id && lockIntent.version === entry.version
        ? lockIntent
        : {
            id: entry.id,
            version: entry.version,
            requestId: crypto.randomUUID(),
          };
    setLockIntent(intent);
    setBusy(true);
    setError("");
    setReview(null);
    try {
      await api(
        `calendar/${entry.id}`,
        {
          version: entry.version,
          locked: !entry.locked,
          requestId: intent.requestId,
        },
        "PATCH",
      );
      await ui.refresh();
      setLockIntent(null);
      ui.toast(entry.locked ? "Đã mở khóa giờ làm." : "Đã khóa giờ làm.");
    } catch (e) {
      setError(message(e));
      if (e instanceof ApiError && e.status === 409) await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function preview() {
    setError("");
    setBusy(true);
    const request: PlanRequest = { mode, days, taskIds };
    if (draft) {
      const { title, starts_at, ends_at, note_id } = draft;
      request.draft = { title, starts_at, ends_at, note_id };
    }
    try {
      const plan = await api<Preview>("planner/preview", request);
      setReview({ plan, request, requestId: crypto.randomUUID() });
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    if (!review?.plan.canApply) return;
    setBusy(true);
    setError("");
    try {
      await api("planner/apply", {
        request: review.request,
        previewId: review.plan.previewId,
        requestId: review.requestId,
      });
    } catch (e) {
      setError(message(e));
      if (e instanceof ApiError && e.status === 409) {
        setReview(null);
        await refresh();
      }
      return;
    } finally {
      setBusy(false);
    }
    ui.open(null);
    ui.toast("Đã áp dụng phương án vào lịch.");
    await refresh();
  }

  return (
    <fieldset
      disabled={busy}
      className="stack min-w-0 [overflow-wrap:anywhere]"
      aria-busy={busy}
    >
      {draft && (
        <div className="rounded-xl bg-[var(--bg)] p-3">
          <div className="row">
            <Clock3 size={18} />
            <strong>Hẹn mới · {draft.title}</strong>
          </div>
          <span className="small muted">{period(draft)} · Chưa lưu</span>
        </div>
      )}
      {review ? (
        <Results plan={review.plan} ui={ui} />
      ) : (
        <>
          {!draft && (
            <div
              className="tabs wrap"
              role="group"
              aria-label="Chế độ xếp lịch"
            >
              {(["new", "replan"] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={mode === value}
                  className={mode === value ? "active" : ""}
                  onClick={() => setMode(value)}
                >
                  {value === "new" ? "Việc chưa có giờ" : "Xếp lại"}
                </button>
              ))}
            </div>
          )}
          <div className="between wrap">
            <div className="tabs" role="group" aria-label="Phạm vi">
              {([1, 7] as const).map((n) => (
                <button
                  key={n}
                  type="button"
                  aria-pressed={days === n}
                  className={days === n ? "active" : ""}
                  onClick={() => setDays(n)}
                >
                  {n === 1 ? "Hôm nay" : "7 ngày"}
                </button>
              ))}
            </div>
            <span className="small muted">
              {range.day.toFormat("dd/MM")}
              {days === 7 &&
                ` – ${range.day.plus({ days: 6 }).toFormat("dd/MM")}`}{" "}
              · Giờ Việt Nam
            </span>
          </div>
          <p className="small muted">
            {mode === "new"
              ? "Giữ nguyên lịch hiện tại. Ưu tiên hạn gần, sau đó đến mức ưu tiên của việc."
              : "Chỉ giờ làm tương lai được chọn và chưa khóa mới có thể dời. Khóa hoặc mở khóa có hiệu lực ngay."}
          </p>
          <div className="between wrap">
            <strong>Đã chọn {taskIds.length} việc</strong>
            {visible.length > 0 && (
              <button
                className="ghost"
                type="button"
                onClick={() =>
                  setSelected(
                    taskIds.length
                      ? []
                      : visible
                          .filter((t) => !active.get(t.id)?.locked)
                          .map((t) => t.id),
                  )
                }
              >
                {taskIds.length ? "Bỏ chọn" : "Chọn tất cả"}
              </button>
            )}
          </div>
          {!visible.length ? (
            <p className="muted">Không có việc phù hợp trong phạm vi này.</p>
          ) : (
            <div className="max-h-[42dvh] overflow-y-auto divide-y divide-[var(--line)]">
              {visible.map((t) => {
                const entry = active.get(t.id);
                const action = entry?.locked ? "Mở khóa" : "Khóa";
                return (
                  <div key={t.id} className="row py-3">
                    <label className="row min-w-0 flex-1 cursor-pointer">
                      <input
                        type="checkbox"
                        disabled={entry?.locked}
                        checked={!entry?.locked && chosen.has(t.id)}
                        onChange={(e) =>
                          setSelected(
                            e.target.checked
                              ? [...selected, t.id]
                              : selected.filter((id) => id !== t.id),
                          )
                        }
                      />
                      <span>
                        <strong>{t.title}</strong>
                        <span className="small muted block">
                          {t.duration_min} phút · Ưu tiên {t.priority}
                          {t.due_at
                            ? ` · Hạn ${stamp(t.due_at)}`
                            : " · Không hạn"}
                        </span>
                        {entry && (
                          <span className="small block text-[var(--accent)]">
                            {period(entry)}
                            {entry.locked && " · Đã khóa"}
                          </span>
                        )}
                      </span>
                    </label>
                    {entry && (
                      <button
                        type="button"
                        className="icon shrink-0"
                        title={action}
                        aria-label={`${action} ${t.title}`}
                        onClick={() => toggleLock(entry)}
                      >
                        {entry.locked ? (
                          <LockKeyhole size={18} />
                        ) : (
                          <LockKeyholeOpen size={18} />
                        )}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="row wrap justify-end">
        <button
          type="button"
          className="ghost"
          data-testid="planner-cancel"
          onClick={() => ui.open(null)}
        >
          Hủy
        </button>
        {review ? (
          <>
            <button
              type="button"
              className="btn secondary"
              onClick={() => {
                setReview(null);
                setError("");
              }}
            >
              Chọn lại
            </button>
            <button
              type="button"
              className="btn"
              data-testid="planner-apply"
              disabled={!review.plan.canApply}
              onClick={apply}
            >
              <Check size={18} /> {busy ? "Đang lưu…" : "Áp dụng"}
            </button>
          </>
        ) : (
          <button
            type="button"
            className="btn"
            data-testid="planner-preview"
            disabled={!draft && !taskIds.length}
            onClick={preview}
          >
            {busy ? "Đang xử lý…" : "Xem trước"} <ArrowRight size={18} />
          </button>
        )}
      </div>
    </fieldset>
  );
}
