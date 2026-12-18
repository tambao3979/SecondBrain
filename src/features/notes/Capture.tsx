"use client";

import { useCallback, useRef, useState } from "react";
import { CalendarPlus, ImagePlus, Save } from "lucide-react";
import type { Note, UI } from "@/domain/model";
import { api, ApiError, message } from "@/features/client";
import { defaultTitle } from "@/domain/search";
import { useGuard } from "./guard";

export function Capture({ ui, text = "" }: { ui: UI; text?: string }) {
  const [body, setBody] = useState(text);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = useRef(false);
  const allowLeave = useRef(false);
  const pending = useRef<{ requestId: string; body_md: string } | null>(null);
  const created = useRef<Note | null>(null);
  const leave = useCallback(
    async () =>
      allowLeave.current ||
      (!active.current &&
        (!body.trim() || window.confirm("Bỏ nội dung chưa lưu?"))),
    [body],
  );
  useGuard(ui, leave, !!body.trim());

  async function capture(attach = false, file?: File) {
    if (active.current) return;
    if (!body.trim()) {
      if (attach) ui.open({ kind: "upload", file });
      return;
    }
    active.current = true;
    setBusy(true);
    setError("");
    try {
      // Resolve an uncertain POST with its original request ID. If the text
      // changed while offline, update the same note instead of creating two.
      async function save(text: string) {
        const request = (pending.current ??= {
          body_md: text,
          requestId: crypto.randomUUID(),
        });
        const prior = created.current;
        created.current = prior
          ? await api<Note>(
              "notes/" + prior.id,
              {
                ...request,
                title: defaultTitle(request.body_md),
                version: prior.version,
              },
              "PATCH",
            )
          : await api<Note>("notes", request);
        pending.current = null;
        return created.current;
      }
      if (pending.current && pending.current.body_md !== body)
        await save(pending.current.body_md);
      const note =
        created.current?.body_md === body ? created.current : await save(body);
      await ui.refresh();
      allowLeave.current = true;
      ui.toast("Đã lưu vào Hộp thư");
      ui.open(attach ? { kind: "upload", noteId: note.id, file } : null);
    } catch (err) {
      if (err instanceof ApiError && err.status >= 400 && err.status < 500)
        pending.current = null;
      setError(message(err));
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
          onChange={(e) => setBody(e.target.value)}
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
      {error && (
        <div className="error" role="alert">
          Chưa lưu – {error}
        </div>
      )}
      <div className="row wrap between">
        <button
          className="btn secondary"
          disabled={busy}
          onClick={() => void capture(true)}
        >
          <ImagePlus size={18} />
          {body.trim() ? "Lưu rồi thêm ảnh" : "Thêm ảnh"}
        </button>
        <button
          className="btn"
          data-testid="capture-save"
          disabled={busy || !body.trim()}
          onClick={() => void capture()}
        >
          <Save size={18} />
          {busy ? "Đang lưu…" : error ? "Thử lại" : "Lưu ghi chú"}
        </button>
      </div>
      <button
        className="ghost"
        disabled={busy}
        onClick={() => {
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
