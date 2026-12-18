import { afterEach, expect, it, vi } from "vitest";
import type { Note } from "@/domain/model";
import { NoteDraft } from "@/features/notes/draft";
import { api, ApiError } from "@/features/client";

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
  const session = new NoteDraft(note, refresh);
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
  const session = new NoteDraft(note, refresh);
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
  const session = new NoteDraft(note, sync);
  request.mockResolvedValueOnce({ ...note, version: 2, pinned: true });
  session.change({ pinned: true });
  expect(await session.flush()).toBe(false);
  expect(await session.flush()).toBe(true);
  expect(request).toHaveBeenCalledTimes(1);
  expect(sync).toHaveBeenCalledTimes(2);
  expect(session.snapshot().error).toBe("");
});
it("keeps the conflicting version separate until explicit overwrite, even when typing continues", async () => {
  const session = new NoteDraft(note, refresh);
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
