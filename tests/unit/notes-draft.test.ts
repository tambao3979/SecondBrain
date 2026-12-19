import { afterEach, expect, it, vi } from "vitest";
import type { Note } from "@/domain/model";
import { NoteDraft } from "@/features/notes/draft";
import { api, ApiError } from "@/features/client";
import {
  captureSlot,
  clearRecovery,
  hasCaptureRecovery,
  hasNoteRecovery,
  noteSlot,
} from "@/features/notes/recovery";

vi.mock("@/features/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/client")>()),
  api: vi.fn(),
}));
const request = vi.mocked(api);
const note: Note = {
  id: "a",
  version: 1,
  created_at: "",
  updated_at: "",
  deleted_at: null,
  title: "Sao Mai",
  body_md: "a",
  source_url: "",
  state: "inbox",
  pinned: false,
  tags: [],
};
const refresh = async () => {};
afterEach(() => {
  request.mockReset();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("debounces 700 ms, coalesces edits during a slow save and waits for the last version on navigation", async () => {
  vi.useFakeTimers();
  const session = new NoteDraft(note, refresh, "w");
  const first = Promise.withResolvers<Note>();
  request
    .mockReturnValueOnce(first.promise)
    .mockResolvedValueOnce({ ...note, body_md: "last", version: 3 });
  session.change({ body_md: "first" });
  await vi.advanceTimersByTimeAsync(699);
  expect(request).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  session.change({ body_md: "middle" });
  session.change({ body_md: "last" });
  await vi.advanceTimersByTimeAsync(800);
  expect(request).toHaveBeenCalledTimes(1);
  const leave = session.leave();
  first.resolve({ ...note, body_md: "first", version: 2 });
  expect(await leave).toBe(true);
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls[1][1]).toMatchObject({
    body_md: "last",
    version: 2,
  });
  expect(session.snapshot()).toMatchObject({
    draft: { body_md: "last" },
    dirty: false,
  });
});

it("does not navigate past an offline error; replays the uncertain save before newer edits", async () => {
  vi.stubGlobal("window", { confirm: () => false });
  const session = new NoteDraft(note, refresh, "w");
  request
    .mockRejectedValueOnce(new ApiError(0, "offline", "offline", {}))
    .mockResolvedValueOnce({ ...note, version: 2, body_md: "first" })
    .mockResolvedValueOnce({ ...note, version: 3, body_md: "second" });
  session.change({ body_md: "first" });
  expect(await session.leave()).toBe(false);
  expect(session.snapshot()).toMatchObject({
    error: "offline",
    draft: { body_md: "first" },
  });
  session.change({ body_md: "second" });
  expect(await session.flush()).toBe(true);
  expect(request.mock.calls[1]).toEqual(request.mock.calls[0]);
  expect(request.mock.calls[2][1]).toMatchObject({
    body_md: "second",
    version: 2,
  });
  expect(session.saved.body_md).toBe("second");
});

it("retries only the read if the list failed to refresh after a confirmed save", async () => {
  const sync = vi
    .fn()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(undefined);
  const session = new NoteDraft(note, sync, "w");
  request.mockResolvedValueOnce({ ...note, version: 2, pinned: true });
  session.change({ pinned: true });
  expect(await session.flush()).toBe(false);
  expect(await session.flush()).toBe(true);
  expect(request).toHaveBeenCalledTimes(1);
  expect(sync).toHaveBeenCalledTimes(2);
  expect(session.snapshot().error).toBe("");
});
it("keeps the conflicting version separate until explicit overwrite, even when typing continues", async () => {
  const session = new NoteDraft(note, refresh, "w");
  const latest = { ...note, body_md: "theirs", version: 4 };
  request
    .mockRejectedValueOnce(
      new ApiError(409, "conflict", "conflict", { latest }),
    )
    .mockResolvedValueOnce({ ...note, version: 5, body_md: "merged" });
  session.change({ body_md: "mine" });
  expect(await session.flush()).toBe(false);
  expect(session.snapshot()).toMatchObject({
    draft: { body_md: "mine" },
    latest,
  });
  session.change({ body_md: "merged" });
  expect(await session.flush()).toBe(false);
  expect(await session.overwrite()).toBe(true);
  expect(request.mock.calls[1][1]).toMatchObject({
    version: 4,
    body_md: "merged",
  });
});

function tab() {
  vi.useFakeTimers();
  const entries = new Map<string, string>();
  const sessionStorage = {
    get length() {
      return entries.size;
    },
    key: (index: number) => Array.from(entries.keys())[index],
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => entries.set(key, value),
    removeItem: (key: string) => entries.delete(key),
  };
  const confirm = vi.fn(() => false);
  vi.stubGlobal("window", { sessionStorage, confirm });
  return { sessionStorage, entries, confirm };
}

it("scopes discard and sign-out, tolerates invalid records and ignores a late response after sign-out", async () => {
  const { entries, sessionStorage } = tab();
  sessionStorage.setItem("unrelated", "keep");
  captureSlot("w").save({ body: "one" });
  captureSlot("other").save({ body: "two" });
  const session = new NoteDraft(note, refresh, "w");
  session.change({ body_md: "draft" });
  expect(hasNoteRecovery("w", note.id)).toBe(true);
  expect(hasNoteRecovery("other", note.id)).toBe(false);
  expect(hasNoteRecovery("w", "another")).toBe(false);
  vi.clearAllTimers();
  const reopened = new NoteDraft(note, refresh, "w");
  reopened.discard();
  expect(hasNoteRecovery("w", note.id)).toBe(false);
  expect(hasCaptureRecovery("w")).toBe(true);
  expect(hasCaptureRecovery("other")).toBe(true);
  const key = Array.from(entries.keys()).find((k) =>
    entries.get(k)?.includes("one"),
  )!;
  sessionStorage.setItem(key, "{");
  expect(hasCaptureRecovery("w")).toBe(false);
  sessionStorage.setItem(key, JSON.stringify({ body: 42 }));
  expect(hasCaptureRecovery("w")).toBe(false);
  reopened.change({ body_md: "in flight" });
  request.mockRejectedValueOnce(new Error("network"));
  const saving = reopened.flush();
  clearRecovery();
  await saving;
  expect(Object.fromEntries(entries)).toEqual({ unrelated: "keep" });
});

it("keeps the editor inert until restore, replays an uncertain PATCH and saves newer fields against its response", async () => {
  tab();
  const first = new NoteDraft(note, refresh, "w");
  const sent = { ...note, version: 2, body_md: "sent", tags: ["A"] };
  const latest = {
    body_md: "new",
    title: "Title",
    source_url: "https://example.org",
    tags: "A, B",
    pinned: true,
    state: "library" as const,
  };
  first.change({ body_md: sent.body_md, tags: "#A, " });
  request.mockRejectedValueOnce(new Error("response lost"));
  const saving = first.flush();
  first.change(latest);
  await saving;
  vi.clearAllTimers();
  const restored = new NoteDraft(sent, refresh, "w");
  expect(restored.snapshot().recovery?.draft).toEqual(latest);
  expect(await restored.flush()).toBe(false);
  expect(await restored.leave()).toBe(true);
  await vi.advanceTimersByTimeAsync(2000);
  expect(request).toHaveBeenCalledTimes(1);
  expect(hasNoteRecovery("w", note.id)).toBe(true);
  const second = Promise.withResolvers<Note>();
  request.mockResolvedValueOnce(sent).mockReturnValueOnce(second.promise);
  restored.restore();
  await vi.advanceTimersByTimeAsync(700);
  expect(request.mock.calls[1]).toEqual(request.mock.calls[0]);
  expect(request.mock.calls[2][1]).toMatchObject({
    ...latest,
    version: 2,
    tags: ["A", " B"],
  });
  expect(noteSlot("w", note.id).read()).toMatchObject({
    draft: latest,
    version: 2,
  });
  second.resolve({ ...note, ...latest, version: 3, tags: ["A", "B"] });
  await restored.flush();
  expect(hasNoteRecovery("w", note.id)).toBe(false);
});

it("prevents implicit overwrite, guards leave and keeps an uncertain copy's request across reload", async () => {
  const { confirm } = tab();
  const session = new NoteDraft(note, refresh, "w");
  session.change({ body_md: "mine" });
  vi.clearAllTimers();
  const theirs = { ...note, version: 4, body_md: "theirs" };
  const conflict = new NoteDraft(theirs, refresh, "w");
  conflict.restore();
  conflict.change({ body_md: "mine too" });
  await vi.advanceTimersByTimeAsync(1000);
  expect(await conflict.leave()).toBe(false);
  expect(confirm).toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();
  expect(conflict.snapshot().latest).toEqual(theirs);
  request.mockRejectedValueOnce(new ApiError(503, "lost", "offline", {}));
  await conflict.action("copy");
  const retry = new NoteDraft(theirs, refresh, "w");
  retry.restore();
  request.mockResolvedValueOnce({ ...note, id: "copy", body_md: "mine too" });
  expect(await retry.flush()).toBe(true);
  expect(request.mock.calls[1]).toEqual(request.mock.calls[0]);
  expect(retry.saved.id).toBe("copy");
  expect(hasNoteRecovery("w", note.id)).toBe(false);
});

it("keeps edits guarded in memory and still saves when storage is blocked or full", async () => {
  const { sessionStorage, confirm } = tab();
  vi.spyOn(sessionStorage, "setItem").mockImplementation(() => {
    throw new Error("full");
  });
  const session = new NoteDraft(note, refresh, "w");
  session.change({ body_md: "new" });
  expect(session.snapshot()).toMatchObject({
    dirty: true,
    storageFailed: true,
    draft: { body_md: "new" },
  });
  request.mockRejectedValueOnce(new Error("offline"));
  expect(await session.leave()).toBe(false);
  expect(confirm).toHaveBeenCalled();
  vi.stubGlobal("window", {
    get sessionStorage() {
      throw new Error("blocked");
    },
  });
  expect(hasCaptureRecovery("w")).toBe(false);
  expect(hasNoteRecovery("w", note.id)).toBe(false);
  request.mockResolvedValueOnce({ ...note, version: 2, body_md: "new" });
  expect(await session.flush()).toBe(true);
  expect(session.saved.body_md).toBe("new");
});

it("restoring text never repeats a trash action or overwrites a deleted note", async () => {
  tab();
  const session = new NoteDraft(note, refresh, "w");
  session.change({ body_md: "recover me" });
  request.mockRejectedValueOnce(new Error("lost"));
  await session.action("trash");
  const trashed = { ...note, version: 2, deleted_at: "2027-01-01" };
  const reopened = new NoteDraft(trashed, refresh, "w");
  reopened.restore();
  expect(reopened.snapshot()).toMatchObject({
    draft: { body_md: "recover me" },
    latest: trashed,
  });
  await reopened.overwrite();
  await vi.advanceTimersByTimeAsync(1000);
  expect(request).toHaveBeenCalledTimes(1);
  request.mockResolvedValueOnce({ ...note, id: "new", body_md: "recover me" });
  expect(await reopened.action("copy")).toBe(true);
  expect(request.mock.calls[1][0]).toBe("notes");
  expect(request.mock.calls[1][1]).not.toHaveProperty("deleted_at");
  expect(hasNoteRecovery("w", note.id)).toBe(false);
});

it("clears recovery at commit even when refresh fails; explicit leave clears only the discarded draft", async () => {
  const { confirm } = tab();
  captureSlot("w").save({ body: "unrelated" });
  const session = new NoteDraft(
    note,
    vi.fn().mockRejectedValue(new Error("read")),
    "w",
  );
  session.change({ body_md: "accepted" });
  request.mockResolvedValueOnce({ ...note, version: 2, body_md: "accepted" });
  expect(await session.flush()).toBe(false);
  expect(hasNoteRecovery("w", note.id)).toBe(false);
  const next = new NoteDraft(session.saved, refresh, "w");
  next.change({ body_md: "discard" });
  request.mockRejectedValueOnce(new Error("offline"));
  confirm.mockReturnValue(true);
  expect(await next.leave()).toBe(true);
  expect(hasNoteRecovery("w", note.id)).toBe(false);
  expect(hasCaptureRecovery("w")).toBe(true);
});
