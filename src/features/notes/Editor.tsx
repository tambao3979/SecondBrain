"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import Markdown from "react-markdown";
import gfm from "remark-gfm";
import {
  Archive,
  CalendarPlus,
  Check,
  CheckSquare,
  ExternalLink,
  ImagePlus,
  Inbox,
  Link2,
  Pin,
  PinOff,
  Trash2,
} from "lucide-react";
import type { Note, UI } from "@/domain/model";
import {
  linkedIds,
  matchRange,
  mention,
  normalize,
  sourceUrl,
  wikiLink,
} from "@/domain/search";
import { NoteDraft } from "./draft";
import { Thumbnail } from "./NotePage";
import { useGuard } from "./guard";
import { RecoveryPrompt, RecoveryWarning } from "./RecoveryPrompt";
import css from "./notes.module.css";

type Props = { ui: UI; id: string; match?: string };

export function Editor(props: Props) {
  return (
    <LoadNote key={props.ui.data.workspaceId + ":" + props.id} {...props} />
  );
}

function LoadNote(props: Props) {
  // Freeze the version we started editing, even if another tab syncs a newer
  // version or moves the note to trash during an unrelated workspace refresh.
  const [initial] = useState(() =>
    props.ui.data.notes.find((n) => n.id === props.id),
  );
  if (!initial) return <p className="muted">Ghi chú không còn khả dụng.</p>;
  return <Edit {...props} initial={initial} />;
}

function Edit({ ui, id, match = "", initial }: Props & { initial: Note }) {
  const [session] = useState(
    () => new NoteDraft(initial, ui.refresh, ui.data.workspaceId),
  );
  const {
    draft,
    dirty,
    error,
    saving,
    latest,
    locked,
    recovery,
    storageFailed,
  } = useSyncExternalStore(
    session.subscribe,
    session.snapshot,
    session.snapshot,
  );
  const [preview, setPreview] = useState(false);
  const rendered = useRef<HTMLDivElement>(null);
  const [hint, setHint] = useState<{
    start: number;
    end: number;
    query: string;
  } | null>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const source = sourceUrl(draft.source_url.trim());
  const change = session.change;
  useGuard(ui, session.leave, dirty);
  useEffect(() => {
    if (!dirty || error || locked) return;
    const save = () => {
      if (document.hidden) void session.flush();
    };
    document.addEventListener("visibilitychange", save);
    return () => document.removeEventListener("visibilitychange", save);
  }, [dirty, error, locked, session]);
  useEffect(() => {
    const area = editor.current;
    if (!match || !area) return;
    const range = matchRange(area.value, match);
    if (range) {
      area.focus();
      area.setSelectionRange(range.start, range.end);
      const ratio = range.start / Math.max(1, area.value.length);
      area.scrollTop = ratio * area.scrollHeight - area.clientHeight / 2;
    }
  }, [match, recovery]);

  const pages = useMemo(
    () =>
      new Map(
        ui.data.notes
          .filter((n) => !n.deleted_at && n.id !== id)
          .map((n) => [n.id, n]),
      ),
    [ui.data.notes, id],
  );
  if (recovery)
    return (
      <RecoveryPrompt
        title={recovery.draft.title}
        body={recovery.draft.body_md}
        uncertain={!!recovery.pending}
        onRestore={session.restore}
        onDiscard={() => {
          session.discard();
          if (initial.deleted_at) ui.open(null);
        }}
      />
    );
  if (initial.deleted_at && !dirty && !locked)
    return <p className="muted">Ghi chú không còn khả dụng.</p>;
  const suggestions = hint
    ? [...pages.values()].filter((n) =>
        normalize(n.title).includes(normalize(hint.query)),
      )
    : [];
  const outgoing = linkedIds(draft.body_md).filter((key) => pages.has(key));
  const incoming = ui.data.links
    .filter((l) => l.to_note_id === id && pages.has(l.from_note_id))
    .map((l) => l.from_note_id);
  const images = ui.data.attachments.filter(
    (a) => a.note_id === id && a.state === "ready",
  );
  const tasks = ui.data.tasks.filter(
    (t) => t.note_id === id && t.status !== "cancelled",
  );
  const events = ui.data.entries.filter(
    (e) => e.note_id === id && e.kind === "event" && !e.cancelled_at,
  );

  function inspect(area: HTMLTextAreaElement) {
    const { selectionStart: start, selectionEnd: end, value } = area;
    const token =
      start === end &&
      /\[\[([^[\]\r\n|]{0,250})(?:\]\])?$/u.exec(value.slice(0, end));
    setHint(token ? { start: token.index, end, query: token[1] } : null);
  }
  function insert(page: Note) {
    if (!hint) return;
    const link = mention(page);
    const body_md =
      draft.body_md.slice(0, hint.start) +
      link +
      draft.body_md.slice(hint.end).replace(/^\]\]/, "");
    change({ body_md });
    setHint(null);
    const pos = hint.start + link.length;
    requestAnimationFrame(() => {
      editor.current?.focus();
      editor.current?.setSelectionRange(pos, pos);
    });
  }
  function create(kind: "task" | "event") {
    // A textarea can have a selection without a React select event, e.g. after
    // selecting all and immediately moving focus to the action button.
    const area = editor.current;
    const range = preview ? window.getSelection() : null;
    const selected = area
      ? area.value.slice(area.selectionStart, area.selectionEnd).trim()
      : range &&
          rendered.current?.contains(range.anchorNode) &&
          rendered.current.contains(range.focusNode)
        ? range.toString().trim()
        : "";
    ui.open({
      kind,
      noteId: id,
      title: (selected || draft.title).slice(0, 250),
    });
  }
  async function finish(result: Promise<boolean | undefined>) {
    if (!(await result)) return;
    if (session.saved.deleted_at) {
      ui.toast("Đã chuyển vào thùng rác");
      ui.open(null);
    } else if (session.saved.id !== id) {
      ui.toast("Đã lưu bản sao");
      ui.open({ kind: "note", id: session.saved.id });
    }
  }
  const pageButton = (key: string) => (
    <button
      key={key}
      className="ghost"
      onClick={() => ui.open({ kind: "note", id: key })}
    >
      <Link2 size={16} />
      {pages.get(key)?.title}
    </button>
  );
  return (
    <div className={"stack " + css.editor}>
      <div className="row between wrap">
        <div className="row wrap">
          <button
            className="ghost"
            disabled={locked}
            onClick={() => change({ pinned: !draft.pinned })}
          >
            {draft.pinned ? (
              <>
                <PinOff size={18} />
                Bỏ ghim
              </>
            ) : (
              <>
                <Pin size={18} />
                Ghim
              </>
            )}
          </button>
          <button
            className="btn secondary"
            disabled={locked}
            onClick={() =>
              change({ state: draft.state === "inbox" ? "library" : "inbox" })
            }
          >
            {draft.state === "inbox" ? (
              <>
                <Archive size={18} />
                Đưa vào kho
              </>
            ) : (
              <>
                <Inbox size={18} />
                Về Hộp thư
              </>
            )}
          </button>
        </div>
        <span
          role="status"
          className="small muted row"
          data-testid="note-status"
        >
          {saving ? (
            "Đang lưu…"
          ) : dirty ? (
            "Chưa lưu"
          ) : (
            <>
              <Check size={16} />
              Đã lưu
            </>
          )}
        </span>
      </div>
      {storageFailed && <RecoveryWarning />}
      {error && (
        <div className="error" role="alert">
          {error}
          {!latest && (
            <button
              className="btn secondary"
              data-testid="note-retry"
              onClick={() => void finish(session.flush())}
            >
              Thử lại
            </button>
          )}
        </div>
      )}
      {latest && (
        <div
          className={"card stack " + css.conflict}
          data-testid="note-conflict"
        >
          <strong>
            Bản trên máy chủ {latest.deleted_at && "· Trong thùng rác"}
          </strong>
          <div className={css.compare}>
            <b>{latest.title}</b>
            <p>{latest.body_md}</p>
            {latest.source_url}
            <br />
            {latest.tags.join(", ")}
            <br />
            {latest.state === "inbox" ? "Hộp thư" : "Kho kiến thức"}
            {latest.pinned && " · Đã ghim"}
          </div>
          <p>Bản của bạn ở bên dưới. Có thể sửa trước khi chọn cách lưu.</p>
          <div className="row wrap">
            <button
              className="btn"
              data-testid="note-copy"
              onClick={() => void finish(session.action("copy"))}
            >
              Lưu bản sao
            </button>
            {!latest.deleted_at && (
              <>
                <button
                  className="btn secondary"
                  data-testid="note-reload"
                  onClick={() => {
                    setHint(null);
                    session.reload();
                  }}
                >
                  Dùng bản máy chủ
                </button>
                <button
                  className="btn danger"
                  data-testid="note-overwrite"
                  onClick={() => void session.overwrite()}
                >
                  Ghi đè bằng bản của tôi
                </button>
              </>
            )}
          </div>
        </div>
      )}
      <label className="field">
        Tiêu đề
        <input
          data-testid="note-title"
          className={css.title}
          maxLength={250}
          value={draft.title}
          disabled={locked}
          onChange={(e) => change({ title: e.target.value })}
        />
      </label>
      <div className="row between wrap">
        <div className="tabs">
          <button
            className={!preview ? "active" : ""}
            onClick={() => setPreview(false)}
          >
            Soạn thảo
          </button>
          <button
            className={preview ? "active" : ""}
            onClick={() => {
              setHint(null);
              setPreview(true);
            }}
          >
            Xem trước
          </button>
        </div>
        <span className="small muted">Markdown · Gõ [[ để liên kết</span>
      </div>
      {preview ? (
        <div ref={rendered} className={css.markdown}>
          <Markdown
            skipHtml
            remarkPlugins={[gfm]}
            urlTransform={(url) =>
              url.startsWith("#note-") ? url : sourceUrl(url)
            }
            components={{
              img: ({ alt }) => <span>{alt}</span>,
              a: ({ href, children }) => {
                if (href?.startsWith("#note-")) {
                  const target = href.slice(6);
                  return pages.has(target) ? (
                    pageButton(target)
                  ) : (
                    <span className="muted">Liên kết không khả dụng</span>
                  );
                }
                return href ? (
                  <a href={href} rel="noopener noreferrer" target="_blank">
                    {children}
                  </a>
                ) : (
                  <span>{children}</span>
                );
              },
            }}
          >
            {draft.body_md.replace(wikiLink, "[Ghi chú](#note-$2)")}
          </Markdown>
        </div>
      ) : (
        <div>
          <textarea
            ref={editor}
            data-testid="note-body"
            disabled={locked}
            rows={9}
            aria-label="Nội dung ghi chú"
            value={draft.body_md}
            onChange={(e) => {
              change({ body_md: e.target.value });
              inspect(e.target);
            }}
            onSelect={(e) => inspect(e.currentTarget)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && hint) {
                e.preventDefault();
                e.stopPropagation();
                setHint(null);
              }
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                void session.flush();
              }
            }}
            onPaste={(e) => {
              const file = Array.from(e.clipboardData.files).find((f) =>
                f.type.startsWith("image/"),
              );
              if (file) {
                e.preventDefault();
                e.stopPropagation();
                ui.open({ kind: "upload", file, noteId: id });
              }
            }}
          />
          {hint && (
            <div className={css.suggestions}>
              {!suggestions.length && (
                <span className="small muted">Không tìm thấy trang khác.</span>
              )}
              {suggestions.map((n) => (
                <button key={n.id} onClick={() => insert(n)}>
                  <b>{n.title}</b>
                  <span className="small muted">
                    {n.body_md.slice(0, 55)} · {n.id.slice(0, 8)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      <div>
        <div className="muted small">
          Chọn một đoạn làm tên việc hoặc sự kiện.
        </div>
        <div className="row wrap">
          <button className="ghost" onClick={() => create("task")}>
            <CheckSquare size={18} />
            Tạo việc
          </button>
          <button className="ghost" onClick={() => create("event")}>
            <CalendarPlus size={18} />
            Tạo sự kiện
          </button>
          <button
            className="ghost"
            onClick={() => ui.open({ kind: "upload", noteId: id })}
          >
            <ImagePlus size={18} />
            Thêm ảnh
          </button>
        </div>
      </div>
      {!!images.length && (
        <div className={css.photos}>
          {images.map((a) => (
            <Thumbnail key={a.id} ui={ui} image={a} />
          ))}
        </div>
      )}
      <label className="field">
        Thẻ (cách nhau bằng dấu phẩy)
        <input
          disabled={locked}
          placeholder="Dự án, Ý tưởng"
          value={draft.tags}
          onChange={(e) => change({ tags: e.target.value })}
        />
      </label>
      <label className="field">
        URL nguồn
        <input
          disabled={locked}
          type="url"
          placeholder="https://…"
          value={draft.source_url}
          onChange={(e) => change({ source_url: e.target.value })}
        />
      </label>
      {source && (
        <a
          href={source}
          target="_blank"
          rel="noopener noreferrer"
          className="row"
        >
          <ExternalLink size={16} />
          Mở nguồn
        </a>
      )}
      {!!outgoing.length && (
        <section>
          <strong>Liên kết đến</strong>
          <div className="row wrap">{outgoing.map(pageButton)}</div>
        </section>
      )}
      {!!incoming.length && (
        <section>
          <strong>Được nhắc trong</strong>
          <div className="row wrap">{incoming.map(pageButton)}</div>
        </section>
      )}
      {!!tasks.length && (
        <section>
          <strong>Việc liên quan</strong>
          {tasks.map((t) => (
            <div key={t.id}>
              <button
                className="ghost"
                onClick={() => ui.open({ kind: "task", id: t.id })}
              >
                <CheckSquare size={16} />
                {t.title}
              </button>
            </div>
          ))}
        </section>
      )}
      {!!events.length && (
        <section>
          <strong>Sự kiện liên quan</strong>
          {events.map((e) => (
            <div key={e.id}>
              <button
                className="ghost"
                onClick={() => ui.open({ kind: "event", id: e.id })}
              >
                <CalendarPlus size={16} />
                {e.title}
              </button>
            </div>
          ))}
        </section>
      )}
      <button
        className="ghost"
        style={{ color: "var(--danger)", alignSelf: "flex-start" }}
        data-testid="note-trash"
        disabled={locked || saving || !!error}
        onClick={() => {
          if (window.confirm("Chuyển ghi chú vào thùng rác?"))
            void finish(session.action("trash"));
        }}
      >
        <Trash2 size={18} />
        Chuyển vào thùng rác
      </button>
    </div>
  );
}
