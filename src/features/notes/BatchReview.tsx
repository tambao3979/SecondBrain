"use client";

import { useCallback, useRef, useState } from "react";
import { ArrowRight, Check, CircleCheck, Undo2 } from "lucide-react";
import type { Note, UI } from "@/domain/model";
import { cleanTags } from "@/domain/search";
import {
  makePatch,
  type BatchChange,
  type NotePatch,
} from "@/domain/note-batch";
import { api, ApiError, message } from "@/features/client";
import { useGuard } from "./guard";
import css from "./notes.module.css";

const labels = {
  library: "Đưa vào kho",
  inbox: "Chuyển về Hộp thư",
  add: "Thêm thẻ",
  remove: "Gỡ thẻ",
  pin: "Ghim",
  unpin: "Bỏ ghim",
};
type Row = Pick<Note, "id" | "version">;
type Change = Row & { patch: NotePatch };
type Request = { requestId: string; items: Change[] };

function describe(patch: NotePatch) {
  if (patch.tags)
    return patch.tags.length
      ? patch.tags.map((t) => "#" + t).join(" · ")
      : "Chưa gắn thẻ";
  if (patch.state)
    return patch.state === "library" ? "Kho kiến thức" : "Hộp thư";
  return patch.pinned ? "Đã ghim" : "Không ghim";
}
function before(note: Note, patch: NotePatch): NotePatch {
  if (patch.tags) return { tags: note.tags };
  if (patch.state) return { state: note.state };
  return { pinned: note.pinned };
}

export function BatchReview({ ui, notes }: { ui: UI; notes: Note[] }) {
  const [kind, setKind] = useState<BatchChange["kind"]>(
    notes.every((n) => n.state === "library") ? "inbox" : "library",
  );
  const [tag, setTag] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [retry, setRetry] = useState<Request>();
  const [undo, setUndo] = useState<Request>();
  const [undone, setUndone] = useState(false);
  const saving = useRef(false);
  useGuard(
    ui,
    useCallback(async () => !saving.current, []),
    busy,
  );

  const tagged = kind === "add" || kind === "remove";
  const change: BatchChange = tagged ? { kind, tag } : { kind };
  const edits = notes.flatMap((note) => {
    const patch = makePatch(note, change);
    return Object.keys(patch).length
      ? [{ note, patch, original: before(note, patch) }]
      : [];
  });
  const available =
    kind === "remove" ? cleanTags(notes.flatMap((n) => n.tags)) : [];
  const badTag = kind === "add" && /[,，]/u.test(tag);

  async function refresh() {
    try {
      await ui.refresh();
      setNeedsRefresh(false);
    } catch {
      setNeedsRefresh(true);
    }
  }
  async function apply() {
    if (saving.current) return;
    const request = retry ??
      undo ?? {
        requestId: crypto.randomUUID(),
        items: edits.map(({ note, patch }) => ({
          id: note.id,
          version: note.version,
          patch,
        })),
      };
    saving.current = true;
    setBusy(true);
    setError("");
    try {
      const { items } = await api<{ items: Row[] }>("note-batch", request);
      setRetry(undefined);
      if (undo) setUndone(true);
      else {
        // Store only touched fields in this dialog, with the versions returned by the write.
        setUndo({
          requestId: crypto.randomUUID(),
          items: items.map((row, i) => ({ ...row, patch: edits[i].original })),
        });
      }
      await refresh();
    } catch (e) {
      if (e instanceof ApiError && e.status >= 400 && e.status < 500) {
        setRetry(undefined);
        setError(message(e));
        if (e.status === 409 || e.status === 404) await refresh();
      } else {
        setRetry(request);
        setError(
          "Chưa xác minh được kết quả. Thử lại để kiểm tra đúng lượt này.",
        );
      }
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  return (
    <div className="stack" aria-busy={busy}>
      {undo ? (
        <div className="stack">
          <h3 className="row" role="status">
            <CircleCheck size={19} />
            {undone ? "Đã hoàn tác" : "Đã cập nhật"} {undo.items.length} ghi
            chú.
          </h3>
          {!undone && (
            <p className="muted">
              Bạn có thể hoàn tác trước khi đóng bảng này. Nếu một ghi chú đã
              thay đổi, hệ thống sẽ giữ nguyên cả nhóm.
            </p>
          )}
        </div>
      ) : (
        <>
          <label className="field">
            Thao tác
            <select
              value={kind}
              disabled={busy || !!retry}
              onChange={(e) => {
                setKind(e.target.value as typeof kind);
                setTag("");
                setError("");
              }}
            >
              {Object.entries(labels).map(([key, text]) => (
                <option key={key} value={key}>
                  {text}
                </option>
              ))}
            </select>
          </label>
          {kind === "add" && (
            <label className="field">
              Thẻ cần thêm
              <input
                maxLength={40}
                placeholder="Ví dụ: Sao Mai"
                value={tag}
                disabled={busy || !!retry}
                onChange={(e) => setTag(e.target.value)}
              />
              {badTag && (
                <small className="error">Chỉ nhập một thẻ mỗi lần.</small>
              )}
            </label>
          )}
          {kind === "remove" && (
            <label className="field">
              Thẻ cần gỡ
              <select
                value={tag}
                disabled={busy || !!retry}
                onChange={(e) => setTag(e.target.value)}
              >
                <option value="">
                  {available.length ? "Chọn thẻ" : "Không có thẻ để gỡ"}
                </option>
                {available.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </label>
          )}
          {!badTag && (
            <div className="stack">
              <h3 aria-live="polite">
                Xem trước · {edits.length}/{notes.length} ghi chú thay đổi
              </h3>
              {!edits.length && (
                <p className="muted">
                  {tagged && !tag
                    ? "Chọn hoặc nhập thẻ để xem thay đổi."
                    : "Không có gì cần thay đổi."}
                </p>
              )}
              {!!edits.length && (
                <ul className={css.preview}>
                  {edits.map(({ note, original, patch }) => (
                    <li key={note.id}>
                      <strong>{note.title}</strong>
                      <div className="row wrap small">
                        <span className="muted">{describe(original)}</span>
                        <ArrowRight size={15} />
                        <b>{describe(patch)}</b>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {needsRefresh && (
        <div className="row wrap" role="alert">
          Chưa tải lại danh sách.{" "}
          <button className="ghost" disabled={busy} onClick={refresh}>
            Tải lại danh sách
          </button>
        </div>
      )}
      <div className="row wrap">
        {!undone && (
          <button
            disabled={busy || badTag || !edits.length}
            className="btn"
            onClick={apply}
          >
            {undo ? <Undo2 size={17} /> : <Check size={17} />}
            {busy
              ? "Đang xử lý…"
              : retry
                ? "Thử lại"
                : undo
                  ? "Hoàn tác"
                  : "Áp dụng cho " + edits.length + " ghi chú"}
          </button>
        )}
        <button
          className="btn secondary"
          disabled={busy}
          onClick={() => ui.open(null)}
        >
          {undo ? "Xong" : "Quay lại"}
        </button>
      </div>
    </div>
  );
}
