import { describe, expect, it } from "vitest";
import type { Note } from "@/domain/model";
import {
  cleanTags,
  defaultTitle,
  indexText,
  linkedIds,
  matchRange,
  mention,
  normalize,
  searchNotes,
  sourceUrl,
} from "@/domain/search";

const sample: Note = {
  id: "aa89f8cf-612d-4176-8304-614734243532",
  title: "Sao Mai",
  state: "library",
  body_md: "",
  tags: [],
  version: 1,
  pinned: false,
  source_url: "",
  deleted_at: null,
  updated_at: "2027-03-15T01:00:00Z",
  created_at: "2027-03-15T01:00:00Z",
};

describe("Tìm ghi chú", () => {
  it("returns original selection offsets even with decomposed Vietnamese, whitespace and supplementary characters", () => {
    const phrase = "QUYẾT\n  ĐỊNH".normalize("NFD");
    const prefix = "  𠮷\tDự án: ";
    const text = prefix + phrase + " dùng mẫu màu xanh";
    expect(normalize(text)).toBe("𠮷 du an: quyet dinh dung mau mau xanh");
    expect(matchRange(text, "  quyết  dinh ")).toEqual({
      start: prefix.length,
      end: prefix.length + phrase.length,
    });
    expect(
      cleanTags([
        " #Dự   Án",
        "du an",
        "Dự án".normalize("NFD"),
        "  ",
        "#Đỏ",
        "do",
      ]),
    ).toEqual(["Dự Án", "Đỏ"]);
    expect(indexText({ ...sample, body_md: text })).toContain(
      "quyet dinh dung mau mau xanh",
    );
  });
  it("ranks titles before tags then body and URL; excludes trash and breaks ties by edit time", () => {
    const notes: Note[] = [
      {
        ...sample,
        id: "source",
        source_url: "https://example.org/duan",
        pinned: true,
      },
      { ...sample, id: "tags", tags: ["dựán"] },
      { ...sample, id: "body", body_md: "dựán" },
      { ...sample, id: "trash", deleted_at: sample.updated_at, title: "Duan" },
      { ...sample, id: "title", title: "Dựán" },
      {
        ...sample,
        id: "newer",
        title: "Dựán",
        updated_at: "2028-01-01T00:00:00Z",
      },
    ];
    expect(
      searchNotes(notes, { q: "duan" }).items.map((i) => i.note.id),
    ).toEqual(["newer", "title", "tags", "body", "source"]);
    expect(searchNotes(notes, { q: "duan" }).items[0].snippet).toBe("Dựán");
    expect(
      searchNotes(notes, { tag: "Duan" }).items.map((i) => i.note.id),
    ).toEqual(["tags"]);
    expect(searchNotes(notes, { state: "inbox" }).items).toEqual([]);
    expect(searchNotes(notes, {}).items[0].note.id).toBe("source");
  });
  it("times and pages 1,000 synthetic notes without losing the matched excerpt", () => {
    const notes = Array.from({ length: 1000 }, (_, i) => ({
      ...sample,
      id: String(i).padStart(4, "0"),
      body_md: "Dự án ".repeat(50) + "mẫu màu xanh",
    }));
    const start = performance.now();
    const first = searchNotes(notes, { q: "mau mau xanh" });
    console.info("Search 1,000 notes (ms):", performance.now() - start);
    expect(first.total).toBe(1000);
    expect(first.items).toHaveLength(20);
    expect(first.items[0].snippet).toContain("mẫu màu xanh");
    expect(first.nextCursor).toBe(20);
    expect(
      searchNotes(notes, { q: "mau mau xanh", cursor: 20 }).items[0].note.id,
    ).toBe("0020");
    expect(
      searchNotes(notes, { q: "mau mau xanh", cursor: 980 }).nextCursor,
    ).toBeNull();
  });
});

it("supports one-line capture with a code point boundary and deduplicates links, not titles", () => {
  expect(defaultTitle("\n\t  " + "𠮷".repeat(81) + "\nnext")).toBe(
    "𠮷".repeat(80),
  );
  const link = mention({ ...sample, title: "[[A | B]]" });
  expect(linkedIds(link + " " + link.toUpperCase() + " [[A]]")).toEqual([
    sample.id,
  ]);
});

it("only opens absolute HTTP(S) sources without credentials", () => {
  for (const value of [
    "javascript:alert(1)",
    "jAvascript://x",
    "data:text/html,test",
    "//example.org",
    "https://user:password@host",
    "http://",
  ])
    expect(sourceUrl(value)).toBe("");
  expect(sourceUrl("https://example.org")).toBe("https://example.org/");
});
