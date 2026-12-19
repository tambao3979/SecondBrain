import { expect, it } from "vitest";
import type { Note } from "@/domain/model";
import { makePatch } from "@/domain/note-batch";

const note: Note = {
  id: "78850739-634e-4379-806b-80e136177aec",
  version: 1,
  title: "Phối màu",
  body_md: "",
  source_url: "",
  state: "inbox",
  pinned: false,
  tags: ["Đỏ   tươi", "#A, B", "do tuoi", "C++"],
  created_at: "2026-12-19T00:00:00Z",
  updated_at: "2026-12-19T00:00:00Z",
  deleted_at: null,
};

it("only patches changed state or pin, including false", () => {
  expect(makePatch(note, { kind: "inbox" })).toEqual({});
  expect(makePatch(note, { kind: "unpin" })).toEqual({});
  const pin = makePatch(note, { kind: "pin" });
  const move = makePatch(note, { kind: "library" });
  expect(pin).toEqual({ pinned: true });
  expect(move).toEqual({ state: "library" });
  const changed = { ...note, ...move, ...pin };
  expect(makePatch(changed, { kind: "library" })).toEqual({});
  expect(makePatch(changed, { kind: "pin" })).toEqual({});
  expect(makePatch(changed, { kind: "unpin" })).toEqual({ pinned: false });
  expect(makePatch(changed, { kind: "inbox" })).toEqual({ state: "inbox" });
});

it("matches Vietnamese tags without changing spelling, order or other legacy tags", () => {
  const tag = " ##ĐỎ  TƯƠI ".normalize("NFD");
  expect(makePatch(note, { kind: "add", tag })).toEqual({});
  expect(makePatch(note, { kind: "add", tag: " # " })).toEqual({});
  expect(makePatch(note, { kind: "remove", tag: "đỏ" })).toEqual({});
  expect(makePatch(note, { kind: "remove", tag })).toEqual({
    tags: ["#A, B", "C++"],
  });
  expect(makePatch(note, { kind: "add", tag: " #Màu   mới " })).toEqual({
    tags: ["Đỏ   tươi", "#A, B", "do tuoi", "C++", "Màu mới"],
  });
  expect(note.tags).toEqual(["Đỏ   tươi", "#A, B", "do tuoi", "C++"]);
});
