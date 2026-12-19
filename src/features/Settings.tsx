import { useState } from "react";
import { Download, Plus, RotateCcw, Trash2, X } from "lucide-react";
import type { Note, Profile, UI, WorkHours } from "@/domain/model";
import { api, message } from "./client";
import { local } from "@/domain/today";
const days = [
  "Thứ Hai",
  "Thứ Ba",
  "Thứ Tư",
  "Thứ Năm",
  "Thứ Sáu",
  "Thứ Bảy",
  "Chủ nhật",
];
export function Settings({ ui }: { ui: UI }) {
  const {
    data: { mode, remaining, profile },
    toast,
    refresh,
  } = ui;
  const [draft, setDraft] = useState(profile),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  function change(i: number, update: (h: WorkHours[number]) => void) {
    const work_hours = structuredClone(draft.work_hours);
    update(work_hours[i]);
    setDraft({ ...draft, work_hours });
  }
  async function save() {
    setBusy(true);
    setError("");
    try {
      const { version, work_hours, reminder_min, ai_enabled } = draft;
      const saved = await api<Profile>(
        "profile",
        {
          requestId: crypto.randomUUID(),
          version,
          work_hours,
          reminder_min,
          ai_enabled,
        },
        "PATCH",
      );
      setDraft(saved);
      await refresh();
      toast("Đã lưu cài đặt.");
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="stack settings">
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <section className="stack card">
          <h2>Giờ làm việc</h2>
          <p className="muted">
            Asia/Ho_Chi_Minh · Xóa tất cả khoảng giờ để đặt ngày nghỉ. Lịch đã
            lưu không bị thay đổi.
          </p>
          {draft.work_hours.map((ranges, i) => (
            <div key={i} className="dayEdit row wrap">
              <b>{days[i]}</b>
              {!ranges.length && <span className="muted">Nghỉ</span>}
              {ranges.map(([a, b], j) => (
                <div key={j} className="row">
                  <input
                    required
                    aria-label={"Bắt đầu " + days[i]}
                    type="time"
                    value={a}
                    onChange={(e) =>
                      change(i, (h) => (h[j][0] = e.target.value))
                    }
                  />
                  –
                  <input
                    required
                    aria-label={"Kết thúc " + days[i]}
                    type="time"
                    value={b}
                    onChange={(e) =>
                      change(i, (h) => (h[j][1] = e.target.value))
                    }
                  />
                  <button
                    type="button"
                    className="icon"
                    aria-label={"Xóa khoảng " + days[i]}
                    onClick={() => change(i, (h) => h.splice(j, 1))}
                  >
                    <X size={16} />
                  </button>
                </div>
              ))}
              <button
                type="button"
                className="icon"
                aria-label={"Thêm khoảng " + days[i]}
                onClick={() =>
                  change(i, (h) =>
                    h.push(
                      h.length === 0 ? ["08:30", "12:00"] : ["13:30", "17:30"],
                    ),
                  )
                }
              >
                <Plus size={16} />
              </button>
            </div>
          ))}
          <label className="field">
            Nhắc trước khi bắt đầu (phút)
            <input
              required
              min={0}
              max={1440}
              type="number"
              value={draft.reminder_min}
              onChange={(e) =>
                setDraft({ ...draft, reminder_min: Number(e.target.value) })
              }
            />
          </label>
          <p className="muted small">
            Nhắc trên web khi đang mở ứng dụng và qua Telegram nếu đã bật nhắc
            lịch trên máy chạy bot. Nhập 0 để tắt cả hai.
          </p>
        </section>
        <section className="stack card">
          <h2>Phân tích ảnh</h2>
          <p>
            {mode === "off"
              ? "Máy chủ chưa bật AI. Bạn vẫn có thể lưu ảnh."
              : mode === "mock"
                ? "Mô phỏng · Kết quả mẫu Sao Mai, không gửi ảnh ra ngoài."
                : "OpenAI · Chỉ gửi từng ảnh khi bạn yêu cầu."}
          </p>
          <label className="row">
            <input
              type="checkbox"
              disabled={mode === "off"}
              checked={mode !== "off" && draft.ai_enabled}
              onChange={(e) =>
                setDraft({ ...draft, ai_enabled: e.target.checked })
              }
            />
            Bật phân tích ảnh
          </label>
          <small>Còn {remaining}/10 lượt hôm nay.</small>
        </section>
        {error && (
          <div role="alert" className="error">
            {error}
          </div>
        )}
        <div>
          <button className="btn" disabled={busy}>
            Lưu cài đặt
          </button>
        </div>
      </form>
      <section className="card stack">
        <h2>Dữ liệu cá nhân</h2>
        <p className="muted">
          Gói ZIP để đọc gồm ghi chú Markdown (cả thùng rác), ảnh đã lưu, việc,
          lịch và liên kết. Không chứa bản nháp AI. Đây không phải bản sao lưu
          phục hồi hệ thống.
        </p>
        <div className="row wrap">
          <a className="btn secondary" href="/api/export" download>
            <Download size={17} />
            Xuất dữ liệu
          </a>
          <button className="ghost" onClick={() => ui.go("trash")}>
            <Trash2 size={17} />
            Thùng rác
          </button>
        </div>
      </section>
    </div>
  );
}
export function Trash({ ui }: { ui: UI }) {
  const notes = ui.data.notes.filter((n) => n.deleted_at);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function act(n: Note, purge: boolean) {
    const pictures = ui.data.attachments.filter((a) => a.note_id === n.id);
    if (
      purge &&
      !confirm(
        "Xóa hẳn “" +
          n.title +
          "”, " +
          pictures.length +
          " ảnh và mọi phân tích, liên kết của ghi chú này? Việc và lịch sẽ được giữ lại nhưng mất nguồn. Không thể hoàn tác.",
      )
    )
      return;
    setBusy(true);
    setError("");
    try {
      const body = { requestId: crypto.randomUUID(), version: n.version };
      if (purge) await api("notes/" + n.id + "/purge", body);
      else await api("notes/" + n.id, { ...body, deleted_at: null }, "PATCH");
      ui.toast(purge ? "Đã xóa hẳn." : "Đã khôi phục.");
    } catch (e) {
      setError(message(e) + " Hãy thử lại.");
    } finally {
      await ui.refresh().catch((err) => setError(message(err)));
      setBusy(false);
    }
  }
  return (
    <div className="card stack">
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!notes.length && <div className="empty">Thùng rác đang trống.</div>}
      {notes.map((n) => (
        <div className="between wrap" key={n.id}>
          <div>
            <h3>{n.title}</h3>
            <span className="small muted">
              Đã xóa {local(n.deleted_at!).toFormat("dd/MM/yyyy HH:mm")}
            </span>
          </div>
          <div className="row wrap">
            <button
              className="btn secondary"
              disabled={
                busy ||
                ui.data.attachments.some(
                  (a) => a.note_id === n.id && a.state === "deleting",
                )
              }
              onClick={() => act(n, false)}
            >
              <RotateCcw size={17} />
              Khôi phục
            </button>
            <button
              className="btn danger"
              disabled={busy}
              onClick={() => act(n, true)}
            >
              <Trash2 size={17} />
              Xóa hẳn
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
