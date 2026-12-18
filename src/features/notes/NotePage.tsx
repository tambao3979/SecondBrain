"use client";

import { useMemo, useState } from "react";
import Image from "next/image";
import {
  Camera,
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
  const [state, setState] = useState<Note["state"] | "">("");
  const [position, setPosition] = useState({ query, offset: 0 });
  const cursor = position.query === query ? position.offset : 0;
  if (position.query !== query) setPosition({ query, offset: 0 });
  const jump = (offset = 0) => setPosition({ query, offset });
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
  const { items, total, nextCursor } = useMemo(
    () => searchNotes(ui.data.notes, { q: query, tag, state: filter, cursor }),
    [ui.data.notes, query, filter, tag, cursor],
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
          {(tag || state || query) && (
            <button
              className="ghost"
              onClick={() => {
                setState("");
                setTag("");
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
        {(total > PAGE_SIZE || cursor > 0) && controls}
      </div>
      {!items.length && (
        <div className="card empty">
          <SearchX size={28} />
          <h3>
            {query || tag || state
              ? "Không tìm thấy ghi chú"
              : screen === "inbox"
                ? "Hộp thư trống"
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
          return (
            <article key={note.id} className={"card " + css.result}>
              <button
                data-testid="note-card"
                className={css.open}
                onClick={() =>
                  ui.open({ kind: "note", id: note.id, match: query })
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
                {snippet && (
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
