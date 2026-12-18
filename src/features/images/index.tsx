"use client";
import { useEffect, useState, useRef } from "react";
import Image from "next/image";
import { Camera, ZoomIn, ZoomOut, ScanText, UploadCloud } from "lucide-react";
import { api, ApiError, message } from "@/features/client";
import type { UI, Note, Run } from "@/domain/model";
import {
  formats,
  maxBytes,
  uploadLimit,
  visionResult,
  type Applied,
} from "@/domain/vision";
import { ReviewForm } from "./review";
import styles from "./images.module.css";

function Photo({ src, alt }: { src: string; alt: string }) {
  const [zoom, setZoom] = useState(1),
    [error, setError] = useState(false);
  return (
    <>
      <div className={styles.photo}>
        <Image
          unoptimized
          width={1280}
          height={720}
          src={src}
          alt={alt}
          style={{ width: zoom * 100 + "%" }}
          onError={() => setError(true)}
          onLoad={() => setError(false)}
        />
      </div>
      {error && (
        <p role="alert" className="error">
          Không xem được ảnh. Kiểm tra tệp và kết nối.
        </p>
      )}
      <div className="row wrap">
        <button
          type="button"
          className="icon"
          disabled={zoom === 1}
          aria-label="Thu nhỏ"
          onClick={() => setZoom(zoom - 1)}
        >
          <ZoomOut size={18} />
        </button>
        <span className="small muted">{zoom * 100}%</span>
        <button
          type="button"
          className="icon"
          disabled={zoom === 5}
          aria-label="Phóng to"
          onClick={() => setZoom(zoom + 1)}
        >
          <ZoomIn size={18} />
        </button>
      </div>
    </>
  );
}
function Preview({ file }: { file: File }) {
  const image = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const url = URL.createObjectURL(file);
    if (image.current) image.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return (
    <div className={styles.photo}>
      <Image
        unoptimized
        ref={image}
        alt="Xem trước ảnh đã chọn"
        src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=="
        width={800}
        height={600}
        style={{ width: "100%" }}
      />
    </div>
  );
}
export function Upload({
  ui,
  noteId,
  file,
}: {
  ui: UI;
  noteId?: string;
  file?: File;
}) {
  const [chosen, setChosen] = useState(file),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const camera = useRef<HTMLInputElement>(null),
    request = useRef("");
  const invalid =
    chosen &&
    (!formats.includes(chosen.type) || chosen.size > maxBytes || !chosen.size);
  function choose(files: FileList | null) {
    if (!files?.length || busy) return;
    setError(files.length > 1 ? "Mỗi lần chỉ lưu một ảnh." : "");
    setChosen(files.length === 1 ? files[0] : undefined);
    request.current = "";
  }
  async function save() {
    if (!chosen || invalid || busy) return;
    setBusy(true);
    setError("");
    try {
      const form = new FormData();
      form.set("file", chosen);
      if (noteId) form.set("noteId", noteId);
      form.set("requestId", (request.current ||= crypto.randomUUID()));
      const answer = await api<{
        id: string;
        noteId: string;
        duplicate: boolean;
      }>("attachments", form);
      await ui.refresh();
      ui.toast(
        answer.duplicate ? "Ảnh đã có. Đang mở lại ảnh gốc." : "Đã lưu ảnh",
      );
      ui.open({ kind: "image", id: answer.id });
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div
      className="stack"
      onPaste={(e) => {
        if (e.clipboardData.files.length) {
          e.stopPropagation();
          e.preventDefault();
          choose(e.clipboardData.files);
        }
      }}
    >
      <p className="muted">
        {noteId
          ? "Gắn ảnh vào ghi chú đang mở."
          : "Tạo ghi chú có ảnh trong Hộp thư."}{" "}
        Bạn có thể dán ảnh trực tiếp. {uploadLimit}
      </p>
      <input
        type="file"
        aria-label="Chọn ảnh"
        className={styles.file}
        disabled={busy}
        accept={formats.join(",")}
        onChange={(e) => choose(e.target.files)}
      />
      <input
        hidden
        type="file"
        ref={camera}
        aria-label="Camera"
        capture="environment"
        accept={formats.join(",")}
        onChange={(e) => choose(e.target.files)}
      />
      <button
        className="btn secondary"
        disabled={busy}
        onClick={() => camera.current?.click()}
      >
        <Camera size={18} /> Chụp ảnh
      </button>
      {chosen && !invalid && <Preview file={chosen} />}
      {(error || invalid) && (
        <p className="error" role="alert">
          {invalid ? uploadLimit : error}
        </p>
      )}
      <div className="row wrap">
        <button
          disabled={busy || !chosen || invalid}
          className="btn"
          onClick={save}
        >
          <UploadCloud size={18} />
          {busy ? "Đang tải…" : error ? "Thử lại" : "Lưu ảnh"}
        </button>
        <button
          className="ghost"
          disabled={busy}
          onClick={() => ui.open(noteId ? { kind: "note", id: noteId } : null)}
        >
          Hủy
        </button>
      </div>
    </div>
  );
}
const failures: Record<string, string> = {
  timeout: "Quá thời gian chờ.",
  provider_limit: "Dịch vụ đã hết hạn mức.",
  network: "Mất kết nối.",
  refusal: "Dịch vụ từ chối đọc ảnh.",
  invalid_output: "Dữ liệu phân tích không hợp lệ.",
};
export function ImageReview({ ui, id }: { ui: UI; id: string }) {
  const attachment = ui.data.attachments.find((a) => a.id === id),
    note = ui.data.notes.find((n) => n.id === attachment?.note_id);
  if (!attachment || !note)
    return <p className="error">Không tìm thấy ảnh. Hãy tải lại trang.</p>;
  if (note.deleted_at || attachment.state !== "ready")
    return (
      <div className="stack">
        Ảnh nằm trong thùng rác hoặc chưa sẵn sàng.
        <button className="btn secondary" onClick={() => ui.go("trash")}>
          Mở thùng rác
        </button>
      </div>
    );
  return <Viewer key={id} ui={ui} id={id} note={note} />;
}
function Viewer({ ui, id, note }: { ui: UI; id: string; note: Note }) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [result, setResult] = useState<Applied>();
  const request = useRef("");
  const { mode, remaining, profile } = ui.data;
  const runs = ui.data.runs
    .filter((r) => r.attachment_id === id)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  const draft = runs.find((r) => r.status === "draft"),
    running = runs.some((r) => r.status === "running"),
    applied = runs.some((r) => r.status === "applied");
  const failed = runs[0]?.status === "failed" ? runs[0] : undefined;
  const parsed = draft && visionResult.safeParse(draft.result_json);
  const refresh = ui.refresh;
  useEffect(() => {
    if (!running || busy) return;
    const timer = setInterval(() => void refresh().catch(() => {}), 3500);
    return () => clearInterval(timer);
  }, [refresh, running, busy]);
  async function analyze() {
    if (busy || running || draft) return;
    setBusy(true);
    setError("");
    setResult(undefined);
    try {
      if (failed) request.current = "";
      const run = await api<Pick<Run, "status" | "error_code">>("analysis", {
        attachmentId: id,
        mode,
        requestId: (request.current ||= crypto.randomUUID()),
      });
      request.current = "";
      if (run.status === "failed")
        setError(failures[run.error_code ?? ""] ?? "Không đọc được ảnh.");
    } catch (e) {
      if (e instanceof ApiError && e.status > 0 && e.status < 500)
        request.current = "";
      setError(message(e));
    } finally {
      try {
        await ui.refresh();
      } catch (e) {
        setError(message(e));
      }
      setBusy(false);
    }
  }
  return (
    <div className={styles.review}>
      <div className={styles.preview}>
        <Photo src={"/api/attachments/" + id} alt={"Ảnh của " + note.title} />
        <button
          className="btn secondary"
          onClick={() => ui.open({ kind: "note", id: note.id })}
        >
          Mở ghi chú · {note.title}
        </button>
        <p className="small muted">Bạn luôn có thể mở ghi chú để nhập tay.</p>
      </div>
      <div className="stack">
        {result && (
          <div className={styles.hint} role="status">
            Đã lưu vào ghi chú · {result.taskIds.length} việc ·{" "}
            {result.eventIds.length} sự kiện.
            {result.taskIds.map((taskId) => (
              <div className="row wrap" key={taskId}>
                <span>{ui.data.tasks.find((t) => t.id === taskId)?.title}</span>
                <button
                  className="btn"
                  onClick={() => ui.open({ kind: "planner", taskId })}
                >
                  Xếp lịch
                </button>
              </div>
            ))}
          </div>
        )}
        {draft && parsed?.success ? (
          <ReviewForm
            key={draft.id}
            ui={ui}
            run={draft}
            original={parsed.data}
            note={note}
            applied={applied}
            onSaved={setResult}
          />
        ) : draft ? (
          <p className="error">Không mở được bản nháp.</p>
        ) : (
          <>
            <strong className="row">
              <ScanText size={18} /> Đọc nội dung ảnh
            </strong>
            {applied && (
              <div className={styles.warn}>
                Ảnh đã được duyệt. Phân tích lại có thể tạo nội dung trùng. Hãy
                so sánh trước khi lưu.
              </div>
            )}
            {mode === "off" || !profile.ai_enabled ? (
              <div className={styles.hint}>
                Phân tích ảnh đang tắt.{" "}
                {mode !== "off" && (
                  <button className="ghost" onClick={() => ui.go("settings")}>
                    Mở Cài đặt
                  </button>
                )}
              </div>
            ) : (
              <>
                <p className={styles.hint}>
                  {mode === "mock"
                    ? "Mô phỏng · Không gửi ảnh đi. Chỉ trả dữ liệu thử, mặc định là mẫu Sao Mai."
                    : "Khi bấm phân tích, chỉ ảnh này sẽ được gửi đến OpenAI để đọc. Kết quả cần bạn duyệt."}
                </p>
                <span className="muted small">
                  Còn {remaining}/10 lượt hôm nay
                </span>
                {(error || failed) && (
                  <p role="alert" className="error">
                    {error ||
                      failures[failed?.error_code ?? ""] ||
                      "Chưa thể phân tích. Ảnh vẫn được lưu."}
                  </p>
                )}
                <button
                  className="btn"
                  disabled={running || busy || remaining <= 0}
                  onClick={analyze}
                >
                  {running || busy
                    ? "Đang phân tích…"
                    : failed || error
                      ? "Thử lại"
                      : applied
                        ? "Phân tích lại"
                        : "Phân tích ảnh"}
                </button>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
