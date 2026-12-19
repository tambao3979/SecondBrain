import type { Note } from "@/domain/model";
import { cleanTags, normalize, sourceUrl } from "@/domain/search";
import type { DB } from "@/server/core";

type Reference = Pick<Note, "id" | "title">;
export type Source = Reference & { snippet: string };

function words(text: string) {
  return normalize(text).match(/[\p{L}\p{N}]+/gu) ?? [];
}

// Keep AI and Sao Mai searchable; remove question phrases before splitting.
const stop = new Set(
  words(
    "ạ bạn ơi cho có của các cái cần cũng đã đang để đến đó đây đâu được gì giúp " +
      "hãy hay hỏi không khi là lại mà mình một nào này nhé những như ở rồi sẽ thế " +
      "thì tôi trong từ từng và về với xin chỉ biết lưu chưa nhất nó nói nhỉ vậy tìm thêm muốn",
  ),
);

function keywords(text: string) {
  const plain = words(text)
    .join(" ")
    .replace(
      /\b(?:chu de|tai sao|vi sao|ra sao|lam sao|bao gio|bao nhieu|ghi chu|du an|lien quan|thong tin|tom tat|tim kiem|giai thich|noi dung|nhac lai|nghien cuu gi ve)\b/g,
      " ",
    );
  return new Set(
    plain.split(/ +/).filter((w) => w.length >= 2 && !stop.has(w)),
  );
}

function clip(text: string, limit: number) {
  return text.length <= limit
    ? text
    : text.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, "") + "…";
}

function excerpt(body: string, terms: Set<string>) {
  // Locate a whole word in the original, not a folded offset or 'ai' in 'mai'.
  let start = 0;
  for (const m of body.matchAll(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu)) {
    if (terms.has(normalize(m[0]))) {
      start = Math.max(0, m.index - 120);
      break;
    }
  }
  if (start && /[\uDC00-\uDFFF]/.test(body[start])) start++;
  return clip((start ? "…" : "") + body.slice(start, start + 701), 700);
}

export async function sources(db: DB, query: string): Promise<Source[]> {
  const terms = [...keywords(query)].filter((w) => w.length <= 64).slice(0, 16);
  if (!terms.length) return [];

  // Only alphanumerics from words() enter the pattern. Rank across the whole
  // workspace using the folded index; fetch original bodies only for the winners.
  const notes = await db.q<Reference & { tags: string[]; hits: string[] }>(
    `select id,title,tags,
       array(select distinct m[1] from regexp_matches(search_text,$2,'g') as matches(m)) as hits
     from notes where user_id=$1 and deleted_at is null and search_text ~ $2
     order by updated_at desc,id`,
    [db.userId, `(?<![[:alnum:]])(${terms.join("|")})(?![[:alnum:]])`],
  );
  const best = notes
    .map(({ id, title, tags, hits }) => {
      const heading = new Set(words(title));
      const labels = new Set(tags.flatMap(words));
      const score = hits.reduce(
        (n, w) => n + (heading.has(w) ? 5 : labels.has(w) ? 4 : 3),
        0,
      );
      return { id, title, tags, hits, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);
  if (!best.length) return [];
  const rows = await db.q<Pick<Note, "id" | "body_md">>(
    "select id,body_md from notes where user_id=$1 and deleted_at is null and id=any($2::uuid[])",
    [db.userId, best.map((n) => n.id)],
  );
  const bodies = new Map(rows.map((n) => [n.id, n.body_md]));
  return best.map(({ id, title, tags, hits }) => ({
    id,
    title,
    snippet: excerpt(
      bodies.get(id) || [title, ...tags].join(" · "),
      new Set(hits),
    ),
  }));
}

type Usage = { tag: string; uses: number };

// Preserve spellings across notes so /goptag can show both counts.
function frequent(db: DB, limit: number) {
  return db.q<Usage>(
    `select tag,count(*)::int as uses
     from notes cross join lateral unnest(tags) as tag
     where user_id=$1 and deleted_at is null
     group by tag order by uses desc,tag limit $2`,
    [db.userId, limit],
  );
}

export async function catalog(db: DB, text: string) {
  const tags = cleanTags(
    (await frequent(db, 120))
      .map((item) => item.tag)
      .filter((tag) => tag.length <= 80),
  ).slice(0, 60);
  const notes = await db.q<Reference & Pick<Note, "tags" | "pinned">>(
    "select id,title,tags,pinned from notes where user_id=$1 and deleted_at is null order by updated_at desc,id",
    [db.userId],
  );
  const terms = keywords(text);
  const phrase = " " + words(text).join(" ") + " ";
  function relevance(label: string) {
    const name = words(label)
      .join(" ")
      .replace(/^du an /, "");
    const tokens = keywords(name);
    if (!tokens.size) return 0;
    if (phrase.includes(" " + name + " ")) return 10 + tokens.size;
    const hits = [...tokens].filter((t) => terms.has(t));
    return hits.length >= 2 || hits.some((t) => t.length >= 5 || t === "ai")
      ? hits.length
      : 0;
  }
  const related = notes
    .map(({ id, title, pinned, tags }) => {
      let score = relevance(title);
      if (score && /^du an\b/.test(normalize(title))) score += 5;
      for (const tag of tags) score = Math.max(score, relevance(tag));
      return { id, title, score: score * 2 + Number(pinned) };
    })
    .filter((n) => n.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 8)
    .map(({ id, title }) => ({ id, title }));
  return { tags, related };
}

function urlKey(raw: string) {
  if (!raw) return "";
  const valid = sourceUrl(raw);
  if (!valid) return "";
  const url = new URL(valid);
  url.hash = "";
  for (const key of [...url.searchParams.keys()]) {
    if (/^(utm_.*|fbclid|gclid)$/i.test(key)) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  return url.origin + url.pathname.replace(/\/$/, "") + url.search;
}

// Dice overlap of distinct terms. Ignore repetitions and small shared templates.
function similar(
  a: Set<string>,
  b: Set<string>,
  minimum: number,
  threshold: number,
) {
  const small = Math.min(a.size, b.size);
  const needed = (threshold * (a.size + b.size)) / 2;
  if (small < minimum || small < needed) return false;
  let common = 0;
  let remaining = a.size;
  for (const word of a) {
    if (b.has(word) && ++common >= needed) return true;
    if (common + --remaining < needed) break;
  }
  return false;
}

const webLink = /https?:\/\/\S+/gi;

export async function duplicates(db: DB): Promise<string[]> {
  // Bound both sides of pairwise comparison, including large web captures.
  const rows = await db.q<Reference & Pick<Note, "source_url" | "body_md">>(
    `select id,title,left(body_md,4096) as body_md,
       case when octet_length(source_url)<=2048 then source_url else '' end as source_url
     from notes where user_id=$1 and deleted_at is null
     order by updated_at desc,id limit 400`,
    [db.userId],
  );
  const notes = rows.map(({ id, title, source_url, body_md }) => {
    const label = title.replace(webLink, "[URL]").replace(/\s+/gu, " ").trim();
    const name = words(title.replace(webLink, ""))
      .join(" ")
      .replace(/^(?:copy of|ban sao cua|ban sao) | (?:copy|ban sao)$/g, "")
      .replace(/^(ghi chu|tom tat|untitled|khong tieu de)$/, "");
    const body = words(body_md.replace(webLink, "")).slice(0, 160);
    const link =
      source_url ||
      [title, body_md.trim()].find(
        (field) => field.length <= 2048 && /^https?:\/\/\S+$/i.test(field),
      );
    return {
      ref: clip(label, 72) + " [" + id.slice(0, 8) + "]",
      url: urlKey(link ?? ""),
      name,
      titleTerms: new Set(name.split(" ")),
      body: new Set(body),
    };
  });
  const lines: string[] = [];
  for (let i = 1; i < notes.length && lines.length < 12; i++) {
    const a = notes[i];
    for (let j = 0; j < i; j++) {
      const b = notes[j];
      let reason: string;
      if (a.url && a.url === b.url) reason = "Trùng URL";
      else if (
        (a.name.length >= 5 && a.name === b.name) ||
        similar(a.titleTerms, b.titleTerms, 3, 0.85)
      )
        reason = "Tiêu đề gần giống";
      else if (similar(a.body, b.body, 7, 0.85)) reason = "Nội dung gần giống";
      else continue;
      lines.push(reason + ": " + a.ref + " ↔ " + b.ref);
      break;
    }
  }
  return lines;
}

function display({ tag, uses }: Usage) {
  return "#" + clip(tag, 80) + " (" + uses + ")";
}

export async function listTags(db: DB): Promise<string[]> {
  return (await frequent(db, 40)).map(display);
}

// Allow one typo in longer words, not e.g. AI/UI or phase-1/phase-2.
function variant(a: string, b: string) {
  if (a === b) return true;
  if (a.length > b.length) return variant(b, a);
  if (a.length < 6 || b.length - a.length > 1 || !/^[a-z]+$/.test(a + b))
    return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return a.slice(i + Number(a.length === b.length)) === b.slice(i + 1);
}

export async function tagSuggestions(db: DB): Promise<string[]> {
  const tags = (await frequent(db, 200))
    .filter(({ tag }) => tag.length <= 80)
    .map((item) => ({
      ...item,
      key: normalize(item.tag).replace(/[\s._-]/g, ""),
    }));
  const targets: typeof tags = [];
  const lines: string[] = [];
  for (const item of tags) {
    if (!item.key) continue;
    const target = targets.find((t) => variant(t.key, item.key));
    if (target) lines.push(display(item) + " → " + display(target));
    else targets.push(item);
    if (lines.length === 12) break;
  }
  return lines;
}
