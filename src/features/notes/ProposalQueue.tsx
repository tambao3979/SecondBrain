"use client";

import { useState } from "react";
import {
  CalendarDays,
  Check,
  CircleCheck,
  FileText,
  Send,
  Tags,
} from "lucide-react";
import type { PendingProposal, UI } from "@/domain/model";
import { local } from "@/domain/today";
import { api, ApiError, message } from "@/features/client";
import css from "./notes.module.css";

const kinds = {
  task: [CircleCheck, "Việc", "Đã tạo việc."],
  event: [CalendarDays, "Lịch", "Đã thêm vào lịch."],
  tags: [Tags, "Thẻ", "Đã thay thẻ."],
} as const;

export function ProposalQueue({ ui }: { ui: UI }) {
  const { proposals, demo } = ui.data;
  const [limit, setLimit] = useState(3);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState<{
    requestId: string;
    item: PendingProposal;
    approve: boolean;
  }>();
  const [committed, setCommitted] = useState("");

  async function reload(afterCommit = false) {
    try {
      await ui.refresh();
      setCommitted("");
      setPending(undefined);
      setError("");
    } catch (e) {
      setError(
        (afterCommit ? "Đã xử lý, nhưng chưa tải lại danh sách. " : "") +
          message(e),
      );
    }
  }
  async function decide(
    item: PendingProposal,
    approve: boolean,
    requestId: string = crypto.randomUUID(),
  ) {
    if (busy || committed) return;
    setBusy(item.id);
    setError("");
    try {
      await api("proposals/decide", { requestId, id: item.id, approve });
      setCommitted(item.id);
      setPending(undefined);
      ui.toast(approve ? kinds[item.kind][2] : "Đã bỏ qua đề xuất.");
      await reload(true);
    } catch (e) {
      if (e instanceof ApiError && [400, 404, 409, 422].includes(e.status)) {
        setPending(undefined);
        setError(message(e));
        // A different tab or the bot may already have resolved this proposal.
        await ui.refresh().catch(() => {});
      } else {
        // Keep the receipt key even if an automatic refresh removes the card.
        setPending({ requestId, item, approve });
        setError(
          "Chưa xác minh được kết quả. Có thể thử lại cùng thao tác hoặc tải lại danh sách.",
        );
      }
    } finally {
      setBusy("");
    }
  }
  if (!proposals.length && !error && !busy) return null;
  return (
    <section className={"card " + css.queue} aria-label="Đề xuất Telegram">
      <header className="between wrap">
        <h2 className="row">
          <Send size={18} />
          Đề xuất Telegram <span className="badge">{proposals.length}</span>
        </h2>
        <span className="small muted">
          {demo ? "Dữ liệu mẫu" : "Sắp hết hạn trước"} · Giờ Việt Nam
        </span>
      </header>
      {error && (
        <div className="row wrap between">
          <span className="error" role="alert">
            {error}
          </span>
          {pending && (
            <button
              className="btn secondary"
              disabled={!!busy}
              onClick={() =>
                decide(pending.item, pending.approve, pending.requestId)
              }
            >
              Thử lại {pending.approve ? "xác nhận" : "bỏ qua"} ·{" "}
              {pending.item.noteTitle || pending.item.title}
            </button>
          )}
          <button
            className="ghost"
            disabled={!!busy}
            onClick={async () => {
              setBusy("reload");
              await reload(!!committed);
              setBusy("");
            }}
          >
            Tải lại đề xuất
          </button>
        </div>
      )}
      {proposals.slice(0, limit).map((item) => {
        const [Icon, label] = kinds[item.kind];
        const subject =
          item.kind === "tags" ? (item.noteTitle ?? item.title) : item.title;
        const source = item.noteId
          ? ui.data.notes.find((n) => n.id === item.noteId)
          : undefined;
        return (
          <article
            key={item.id}
            className={css.proposal}
            aria-busy={busy === item.id}
          >
            <div className={css.proposalText}>
              <div className="row wrap">
                <span className="badge">
                  <Icon size={14} />
                  {label}
                </span>
                <strong>{item.title}</strong>
              </div>
              {item.kind === "tags" && (
                <span className="small muted">
                  Hiện tại: {source?.tags.join(", ") || "Chưa gắn thẻ"}
                </span>
              )}
              <span>{item.detail}</span>
              {source && (
                <button
                  className={css.source}
                  onClick={() => ui.open({ kind: "note", id: source.id })}
                >
                  <FileText size={14} />
                  {source.title}
                </button>
              )}
              {item.outdated ? (
                <span className="error small">
                  Nguồn đã thay đổi. Hãy gửi lệnh mới trên Telegram.
                </span>
              ) : (
                !demo && (
                  <span className="small muted">
                    Hết hạn{" "}
                    <time dateTime={item.expiresAt}>
                      {local(item.expiresAt).toFormat("HH:mm · dd/MM/yyyy")}
                    </time>
                  </span>
                )
              )}
            </div>
            {committed === item.id ? (
              <span className="badge">Đã xử lý</span>
            ) : (
              <div className="row wrap">
                <button
                  className="ghost"
                  disabled={!!busy || !!pending || !!committed}
                  aria-label={"Bỏ qua đề xuất: " + subject}
                  onClick={() => decide(item, false)}
                >
                  Bỏ qua
                </button>
                {!item.outdated && (
                  <button
                    className="btn"
                    disabled={!!busy || !!pending || !!committed}
                    aria-label={"Xác nhận đề xuất: " + subject}
                    onClick={() => decide(item, true)}
                  >
                    <Check size={15} />
                    Xác nhận
                  </button>
                )}
              </div>
            )}
          </article>
        );
      })}
      {proposals.length > limit && (
        <button className="ghost addLine" onClick={() => setLimit(limit + 5)}>
          Xem thêm đề xuất ({proposals.length - limit})
        </button>
      )}
    </section>
  );
}
