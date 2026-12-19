"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CalendarPlus, ImagePlus, Save } from "lucide-react";
import type { Note, UI } from "@/domain/model";
import { api, ApiError, message } from "@/features/client";
import { defaultTitle } from "@/domain/search";
import { useGuard } from "./guard";
import { captureSlot, type CaptureRecovery } from "./recovery";
import { RecoveryPrompt, RecoveryWarning } from "./RecoveryPrompt";

export function Capture({ ui, text = "" }: { ui: UI; text?: string }) {
  return <Compose key={ui.data.workspaceId} ui={ui} text={text} />;
}

function Compose({ ui, text }: { ui: UI; text: string }) {
  const [slot] = useState(() => captureSlot(ui.data.workspaceId));
  const [initial] = useState(slot.read);
  const [recovery, setRecovery] = useState(initial);
  const [draft, setDraft] = useState<CaptureRecovery>({ body: text });
  const [storageFailed, setStorageFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = useRef(false);
  const allowLeave = useRef(false);
  const { body, pending, target, conflict } = draft;
  const [confirmed, setConfirmed] = useState<Note>();
  const dirty =
    !recovery &&
    (!!pending || !!conflict || (!!body.trim() && body !== confirmed?.body_md));

  // Search can open a prefilled capture. Do not replace an existing draft
  // with the query before the user has made a recovery decision.
  const { toast } = ui;
  useEffect(() => {
    if (!initial && text.trim() && !slot.save({ body: text }))
      toast(
        "Không thể giữ bản nháp trong tab này. Hãy lưu trước khi tải lại trang.",
      );
  }, [slot, text, initial, toast]);

  function checkpoint(next: CaptureRecovery) {
    setDraft(next);
    const keep =
      next.pending ||
      next.conflict ||
      (next.body.trim() && next.body !== confirmed?.body_md);
    const stored = slot.save(keep ? next : undefined);
    // If storage filled between typing and sending, an older checkpoint
    // without this request ID could create a duplicate after a lost response.
    if (
      !stored &&
      next.pending &&
      slot.read()?.pending?.requestId !== next.pending.requestId
    )
      slot.save();
    setStorageFailed(!stored);
  }
  const leave = useCallback(async () => {
    if (allowLeave.current) return true;
    if (active.current) return false;
    if (!dirty) return true;
    if (!window.confirm("Bỏ nội dung chưa lưu?")) return false;
    slot.save();
    return true;
  }, [dirty, slot]);
  useGuard(ui, leave, dirty);

  if (recovery)
    return (
      <RecoveryPrompt
        body={recovery.body}
        uncertain={!!recovery.pending}
        onRestore={() => {
          setDraft(recovery);
          setRecovery(undefined);
        }}
        onDiscard={() => {
          checkpoint({ body: text });
          setRecovery(undefined);
        }}
      />
    );

  async function capture(attach = false, file?: File, copy = false) {
    if (active.current || (conflict && !copy)) return;
    if (!body.trim()) {
      if (attach) ui.open({ kind: "upload", file });
      return;
    }
    active.current = true;
    setBusy(true);
    setError("");
    let prior = copy ? undefined : target;
    let request = pending;
    async function save() {
      request ??= { requestId: crypto.randomUUID() };
      const body_md = request.body ?? body;
      const values = { body_md, requestId: request.requestId };
      checkpoint({ body, target: prior, pending: request });
      const saved = prior
        ? await api<Note>(
            "notes/" + prior.id,
            {
              ...values,
              title: defaultTitle(body_md),
              version: prior.version,
            },
            "PATCH",
          )
        : await api<Note>("notes", values);
      request = undefined;
      prior = { id: saved.id, version: saved.version };
      return saved;
    }
    try {
      // Replay the unacknowledged operation verbatim before applying newer
      // text to the returned ID and version. Never POST that newer text again.
      const saved = pending ? await save() : copy ? undefined : confirmed;
      const note = saved?.body_md === body ? saved : await save();
      setConfirmed(note);
      setDraft({ body, target: { id: note.id, version: note.version } });
      setStorageFailed(!slot.save());
      await ui.refresh();
      allowLeave.current = true;
      ui.toast("Đã lưu vào Hộp thư");
      ui.open(attach ? { kind: "upload", noteId: note.id, file } : null);
    } catch (err) {
      if (!request) {
        setError("Đã lưu nhưng chưa tải lại được danh sách. " + message(err));
      } else {
        // An auth challenge, timeout or rate limit on a retry says nothing
        // about whether the original request committed.
        const rejected =
          err instanceof ApiError &&
          [400, 404, 409, 413, 422].includes(err.status);
        const changed = rejected && (err.status === 409 || err.status === 404);
        checkpoint({
          body,
          target: prior,
          pending: rejected ? undefined : request,
          conflict: changed,
        });
        setError(changed ? "" : "Chưa lưu – " + message(err));
      }
    } finally {
      active.current = false;
      setBusy(false);
    }
  }
  return (
    <div className="stack">
      <label className="field">
        Nội dung ghi chú
        <textarea
          data-testid="capture-body"
          autoFocus
          rows={7}
          placeholder="Ghi lại một ý tưởng…"
          value={body}
          disabled={busy}
          onChange={(e) => {
            const next = e.target.value;
            checkpoint({
              ...draft,
              body: next,
              pending: pending && { ...pending, body: pending.body ?? body },
            });
          }}
          onPaste={(e) => {
            const file = Array.from(e.clipboardData.files).find((f) =>
              f.type.startsWith("image/"),
            );
            if (file) {
              e.preventDefault();
              e.stopPropagation();
              void capture(true, file);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              void capture();
            }
          }}
        />
      </label>
      <div className="small muted">
        Dòng đầu tiên sẽ là tiêu đề. Nhấn Ctrl/⌘ + Enter để lưu vào Hộp thư.
      </div>
      {storageFailed && <RecoveryWarning />}
      {conflict && (
        <div className="error stack" role="alert">
          Ghi chú trên máy chủ đã thay đổi hoặc không còn khả dụng. Có thể lưu
          nội dung này thành bản sao để không ghi đè.
          <button
            className="btn"
            disabled={busy || !body.trim()}
            onClick={() => void capture(false, undefined, true)}
          >
            Lưu bản sao
          </button>
        </div>
      )}
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      <div className="row wrap between">
        <button
          className="btn secondary"
          disabled={busy || conflict}
          onClick={() => void capture(true)}
        >
          <ImagePlus size={18} />
          {body.trim() ? "Lưu rồi thêm ảnh" : "Thêm ảnh"}
        </button>
        <button
          className="btn"
          data-testid="capture-save"
          disabled={busy || conflict || !body.trim()}
          onClick={() => void capture()}
        >
          <Save size={18} />
          {busy ? "Đang lưu…" : error ? "Thử lại" : "Lưu ghi chú"}
        </button>
      </div>
      <button
        className="ghost"
        disabled={busy || !!pending || !!target || conflict}
        onClick={() => {
          slot.save();
          allowLeave.current = true;
          ui.open({ kind: "quick", text: body });
        }}
      >
        <CalendarPlus size={18} />
        Chuyển sang nhập nhanh việc / sự kiện
      </button>
    </div>
  );
}
