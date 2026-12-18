import type { Note } from "@/domain/model";

export const PAGE_SIZE = 20;

export function normalize(text: string) {
  return text
    .normalize("NFD")
    .toLowerCase()
    .replace(/đ/g, "d")
    .replace(/\p{M}/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
}

// A newline separates fields: a normalized phrase cannot straddle two tags.
export function indexText(
  note: Pick<Note, "title" | "tags" | "body_md" | "source_url">,
) {
  return [note.title, ...note.tags, note.body_md, note.source_url]
    .map(normalize)
    .join("\n");
}

export function cleanTags(tags: string[]) {
  const unique = new Map<string, string>();
  for (const raw of tags) {
    const tag = raw.trim().replace(/^#+/, "").trim().replace(/\s+/gu, " ");
    const key = normalize(tag);
    if (key && !unique.has(key)) unique.set(key, tag);
  }
  return Array.from(unique.values());
}

export function sourceUrl(text: string) {
  if (!/^https?:\/\//i.test(text)) return "";
  try {
    const url = new URL(text);
    return url.username || url.password ? "" : url.href;
  } catch {
    return "";
  }
}

export function defaultTitle(body: string) {
  const line = body.trimStart().split(/\r?\n/, 1)[0];
  return (line.match(/^.{0,80}/u)?.[0] ?? "").trim();
}

// Preserve a readable label in Markdown, but resolve only the UUID, never the label.
export const wikiLink =
  /\[\[([^[\]|\r\n]{1,250})\|([\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})\]\]/giu;

export function mention(note: Pick<Note, "id" | "title">) {
  return (
    "[[" +
    (note.title.replace(/[[\]|\r\n]/g, " ").trim() || "Ghi chú") +
    "|" +
    note.id +
    "]]"
  );
}

export function linkedIds(text: string) {
  const ids = new Set<string>();
  for (const match of text.matchAll(wikiLink)) ids.add(match[2].toLowerCase());
  return Array.from(ids);
}

// Translate the folded match back to UTF-16 offsets for textarea selection,
// including combining marks and runs of whitespace. Only map visible results.
export function matchRange(text: string, query: string) {
  const phrase = normalize(query);
  if (!phrase) return null;
  const offset = normalize(text).indexOf(phrase);
  if (offset < 0) return null;
  let folded = 0,
    start = -1;
  for (const part of text.matchAll(/\s+|\P{M}\p{M}*/gu)) {
    const value = part[0];
    const size = /^\s/u.test(value)
      ? Number(folded > 0)
      : normalize(value).length;
    if (!size) continue;
    if (start < 0 && folded + size > offset) start = part.index;
    folded += size;
    if (folded >= offset + phrase.length)
      return { start, end: part.index + value.length };
  }
  return null;
}

export function snippet(text: string, query: string) {
  const range = matchRange(text, query);
  const from = Math.max(0, (range?.start ?? 0) - 48);
  const to = Math.max(from + 150, range?.end ?? 0);
  return (
    (from ? "…" : "") + text.slice(from, to) + (to < text.length ? "…" : "")
  );
}

export type Filters = {
  q?: string;
  tag?: string;
  state?: Note["state"];
  cursor?: number;
};

export function searchNotes(notes: Note[], filters: Filters) {
  const query = normalize(filters.q ?? "");
  const tag = normalize(filters.tag ?? "");
  const hits: { note: Note; score: number }[] = [];
  for (const note of notes) {
    if (note.deleted_at || (filters.state && note.state !== filters.state))
      continue;
    if (tag && !note.tags.some((t) => normalize(t) === tag)) continue;
    const score = !query
      ? note.pinned
        ? 0
        : 1
      : normalize(note.title).includes(query)
        ? 0
        : note.tags.some((t) => normalize(t).includes(query))
          ? 1
          : normalize(note.body_md).includes(query)
            ? 2
            : normalize(note.source_url).includes(query)
              ? 3
              : -1;
    if (score >= 0) hits.push({ note, score });
  }
  hits.sort(
    (a, b) =>
      a.score - b.score ||
      b.note.updated_at.localeCompare(a.note.updated_at) ||
      a.note.id.localeCompare(b.note.id),
  );
  const cursor = filters.cursor ?? 0;
  const next = cursor + PAGE_SIZE;
  const items = hits.slice(cursor, next).map(({ note, score }) => {
    const field =
      score === 3
        ? note.source_url
        : score === 1 && query
          ? note.tags.find((t) => normalize(t).includes(query))!
          : score === 0 && query && !normalize(note.body_md).includes(query)
            ? note.title
            : note.body_md;
    return { note, snippet: snippet(field, query) };
  });
  return {
    items,
    total: hits.length,
    nextCursor: next < hits.length ? next : null,
  };
}
