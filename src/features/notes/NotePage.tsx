"use client";

import { useMemo, useState } from "react";
import Image from "next/image";
import {
  Camera,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  FilePlus2,
  ImagePlus,
  Pin,
  SearchX,
  Tags,
} from "lucide-react";
import { ZONE, type UI, type Attachment, type Note } from "@/domain/model";
import {
  cleanTags,
  matchRange,
  PAGE_SIZE,
  searchNotes,
  wikiLink,
} from "@/domain/search";
import css from "./notes.module.css";

type Props = { ui: UI; screen: "inbox" | "library" | "search"; query: string };
const date = new Intl.DateTimeFormat("vi-VN", {
  timeZone: ZONE,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

export function Highlight({ text, query }: { text: string; query: string }) {
  const range = matchRange(text, query);
  if (!range) return text;
  return (
    <>
      {text.slice(0, range.start)}
      <mark>{text.slice(range.start, range.end)}</mark>
      {text.slice(range.end)}
    </>
  );
}

export function Thumbnail({ ui, image }: { ui: UI; image: Attachment }) {
  const run = ui.data.runs.find((r) => r.attachment_id === image.id);
  const label = !run
    ? "Chờ đọc"
    : (
        {
          draft: "Chờ duyệt",
          running: "Đang đọc",
          failed: "Lỗi đọc ảnh",
          dismissed: "Đã bỏ qua",
          applied: "Đã duyệt",
        } as const
      )[run.status];
  return (
    <button
      type="button"
      data-testid="note-attachment"
      className={css.thumbnail}
      onClick={() => ui.open({ kind: "image", id: image.id })}
    >
      <Image
        unoptimized
        width={86}
        height={72}
        src={"/api/attachments/" + image.id}
        alt="Mở ảnh"
      />
      <span>{label}</span>
    </button>
  );
}

export function NotePage(props: Props) {
  return <Results key={props.screen} {...props} />;
}

function Results({ ui, screen, query }: Props) {
  const [tag, setTag] = useState("");
  const [category, setCategory] = useState("");
  const [selected, setSelected] = useState<Note[] | null>(null);
  const [state, setState] = useState<Note["state"] | "">("");
  const [position, setPosition] = useState({ query, offset: 0 });
  const cursor = position.query === query ? position.offset : 0;
  if (position.query !== query) {
    setPosition({ query, offset: 0 });
    setSelected(null);
  }
  const jump = (offset = 0) => {
    setSelected(null);
    setPosition({ query, offset });
  };
  const filter = screen === "search" ? state || undefined : screen;
  const tags = useMemo(
    () =>
      cleanTags(
        ui.data.notes
          .filter((n) => !n.deleted_at && (!filter || n.state === filter))
          .flatMap((n) => n.tags),
      ).sort((a, b) => a.localeCompare(b, "vi")),
    [ui.data.notes, filter],
  );
  const images = useMemo(() => {
    const map = new Map<string, Attachment[]>();
    for (const image of ui.data.attachments) {
      if (image.state !== "ready") continue;
      const list = map.get(image.note_id);
      if (list) list.push(image);
      else map.set(image.note_id, [image]);
    }
    return map;
  }, [ui.data.attachments]);
  const { items, total, nextCursor } = useMemo(() => {
    const notes = category
      ? ui.data.notes.filter((n) => {
          switch (category) {
            case "untagged":
              return !n.tags.length;
            case "pinned":
              return n.pinned;
            case "source":
              return !!n.source_url;
            case "photo":
              return images.has(n.id);
          }
        })
      : ui.data.notes;
    return searchNotes(notes, { q: query, tag, state: filter, cursor });
  }, [ui.data.notes, category, images, query, filter, tag, cursor]);
  // Don't silently change the selection when an edit arrives from another tab.
  const stale = selected?.some(
    (n) =>
      !items.some(({ note }) => note.id === n.id && note.version === n.version),
  );
  const all = !stale && selected?.length === items.length;
  const toggle = (note: Note) =>
    setSelected((current) =>
      current?.some((n) => n.id === note.id)
        ? current.filter((n) => n.id !== note.id)
        : [...(current ?? []), note],
    );
  const capture = () => ui.open({ kind: "capture", text: query });
  const controls = (
    <div className="row">
      <button
        className="icon"
        aria-label="Trang trước"
        disabled={!cursor}
        onClick={() => jump(cursor - PAGE_SIZE)}
      >
        <ChevronLeft size={18} />
      </button>
      <span className="small">
        {cursor / PAGE_SIZE + 1} / {Math.max(1, Math.ceil(total / PAGE_SIZE))}
      </span>
      <button
        className="icon"
        aria-label="Trang sau"
        disabled={nextCursor === null}
        onClick={() => jump(nextCursor ?? cursor)}
      >
        <ChevronRight size={18} />
      </button>
    </div>
  );
  return (
    <div className="stack">
      <div className="row wrap between">
        <div className={"row wrap " + css.filters}>
          {screen === "search" && (
            <select
              aria-label="Lọc trạng thái"
              value={state}
              onChange={(e) => {
                setState(e.target.value as typeof state);
                setTag("");
                jump();
              }}
            >
              <option value="">Tất cả ghi chú</option>
              <option value="inbox">Hộp thư</option>
              <option value="library">Kho kiến thức</option>
            </select>
          )}
          <label className="row">
            <Tags size={18} />
            <select
              aria-label="Lọc thẻ"
              value={tag}
              onChange={(e) => {
                setTag(e.target.value);
                jump();
              }}
            >
              <option value="">Tất cả thẻ</option>
              {tags.map((t) => (
                <option key={t}>{t}</option>
              ))}
              {tag && !tags.includes(tag) && <option>{tag}</option>}
            </select>
          </label>
          <select
            aria-label="Lọc đặc điểm"
            value={category}
            onChange={(e) => {
              setCategory(e.target.value);
              jump();
            }}
          >
            <option value="">Tất cả đặc điểm</option>
            <option value="untagged">Chưa gắn thẻ</option>
            <option value="pinned">Đã ghim</option>
            <option value="source">Có liên kết nguồn</option>
            <option value="photo">Có ảnh</option>
          </select>
          {(tag || state || query || category) && (
            <button
              className="ghost"
              onClick={() => {
                setState("");
                setTag("");
                setCategory("");
                jump();
                if (query) ui.go(screen === "search" ? "library" : screen);
              }}
            >
              Bỏ bộ lọc
            </button>
          )}
        </div>
        <div className="row wrap">
          <button
            className="btn secondary"
            onClick={() => ui.open({ kind: "upload" })}
          >
            <ImagePlus size={18} />
            Thêm ảnh
          </button>
          <button className="btn" onClick={capture}>
            <FilePlus2 size={18} />
            Ghi nhanh
          </button>
        </div>
      </div>
      <div className="row between wrap">
        <span className="small muted" aria-live="polite">
          {total} {query ? "kết quả" : "ghi chú"}
          {!query && total > 0
            ? " · Ghim trước, sau đó theo lần sửa gần nhất"
            : ""}
        </span>
        {!selected && !!items.length && (
          <button className="ghost" onClick={() => setSelected([])}>
            <CheckSquare size={16} />
            Chọn nhiều
          </button>
        )}
        {(total > PAGE_SIZE || cursor > 0) && controls}
      </div>
      {selected && (
        <div className={css.selection}>
          <div className="between wrap">
            <button
              className="ghost"
              disabled={!items.length}
              onClick={() => setSelected(all ? [] : items.map((i) => i.note))}
            >
              {all ? "Bỏ chọn cả trang" : "Chọn cả trang"}
            </button>
            <span className="small" aria-live="polite">
              Đã chọn {selected.length}/{items.length}
            </span>
            <div className="row wrap">
              <button className="ghost" onClick={() => setSelected(null)}>
                Hủy chọn
              </button>
              <button
                className="btn"
                disabled={!selected.length || stale}
                onClick={() => {
                  ui.open({ kind: "batch", notes: selected });
                  setSelected(null);
                }}
              >
                Xem trước
              </button>
            </div>
          </div>
          {stale && (
            <p role="alert" className="error small">
              Danh sách đã thay đổi. Vui lòng chọn lại ghi chú.
            </p>
          )}
        </div>
      )}
      {!items.length && (
        <div className="card empty">
          <SearchX size={28} />
          <h3>
            {query || tag || state || category
              ? "Không tìm thấy ghi chú"
              : screen === "inbox"
                ? ui.data.proposals.length
                  ? "Không còn ghi chú cần sắp xếp"
                  : "Hộp thư trống"
                : "Chưa có ghi chú ở đây"}
          </h3>
          <p>
            {cursor
              ? "Trang này không còn kết quả."
              : screen === "library" && !tag && !query
                ? "Mở một ghi chú trong Hộp thư và chọn Đưa vào kho."
                : "Thử đổi bộ lọc hoặc ghi lại một ý tưởng mới."}
          </p>
          {cursor > 0 && (
            <button className="btn secondary" onClick={() => jump()}>
              Trang đầu
            </button>
          )}
        </div>
      )}
      <div className={css.grid}>
        {items.map(({ note, snippet }) => {
          const photos = images.get(note.id);
          const checked = selected?.some((n) => n.id === note.id);
          return (
            <article
              key={note.id}
              className={
                "card " + css.result + (checked ? " " + css.selected : "")
              }
            >
              {selected && (
                <label className={"row " + css.pick}>
                  <input
                    type="checkbox"
                    aria-label={"Chọn " + note.title}
                    checked={!!checked}
                    onChange={() => toggle(note)}
                  />
                  {checked ? "Đã chọn" : "Chọn"}
                </label>
              )}
              <button
                data-testid="note-card"
                className={css.open}
                onClick={() =>
                  selected
                    ? toggle(note)
                    : ui.open({ kind: "note", id: note.id, match: query })
                }
              >
                <span className="row between wrap small muted">
                  <time dateTime={note.updated_at}>
                    {date.format(new Date(note.updated_at))}
                  </time>
                  <span className="row">
                    {screen === "search" &&
                      (note.state === "inbox" ? "Hộp thư" : "Kho")}
                    {note.pinned && <Pin aria-label="Đã ghim" size={16} />}
                    {photos && (
                      <>
                        <Camera size={16} />
                        {photos.length}
                      </>
                    )}
                  </span>
                </span>
                <strong>
                  <Highlight text={note.title} query={query} />
                </strong>
                {snippet && snippet.trim() !== note.title && (
                  <span className={css.excerpt}>
                    <Highlight
                      text={snippet.replace(wikiLink, "[[$1]]")}
                      query={query}
                    />
                  </span>
                )}
              </button>
              {!!photos && (
                <div className={css.photos}>
                  {photos.map((photo) => (
                    <Thumbnail key={photo.id} image={photo} ui={ui} />
                  ))}
                </div>
              )}
              {!!note.tags.length && (
                <div className="row wrap">
                  {note.tags.map((t) => (
                    <button
                      key={t}
                      className="badge"
                      onClick={() => {
                        setTag(t);
                        jump();
                      }}
                    >
                      #{t}
                    </button>
                  ))}
                </div>
              )}
            </article>
          );
        })}
      </div>
      {items.length > 0 && total > PAGE_SIZE && controls}
    </div>
  );
}
