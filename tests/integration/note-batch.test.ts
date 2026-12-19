import { expect, it } from "vitest";
import type { Note } from "@/domain/model";
import { makePatch, type NotePatch } from "@/domain/note-batch";
import type { Context } from "@/server/core";
import { context } from "@/server/db";
import { dispatch } from "@/server/dispatch";
import { saveNote } from "@/server/notes";
import { newUser } from "./user";

type Revision = Pick<Note, "id" | "version">;

function batch(
  ctx: Context,
  items: (Revision & { patch: NotePatch })[],
  requestId = crypto.randomUUID(),
) {
  return dispatch(ctx, "note-batch", "POST", { requestId, items }) as Promise<{
    items: Revision[];
  }>;
}

function load(ctx: Context, id: string) {
  return dispatch(ctx, "notes/" + id, "GET", {}) as Promise<Note>;
}

it("applies changes once, indexes tags, and undoes using only returned revisions and local originals", async () => {
  const ctx = context(await newUser());
  const legacy = "Thẻ, dài ".repeat(30).trim();
  const [a, b, c] = await ctx.tx(async (db) => [
    await saveNote(db, { title: "A", tags: [legacy], body_md: "Bản riêng" }),
    await saveNote(db, { title: "B", tags: ["Mẫu"], pinned: true }),
    await saveNote(db, { title: "C", state: "library" }),
  ]);
  const requestId = crypto.randomUUID();
  const items = [
    {
      id: a.id,
      version: a.version,
      patch: {
        ...makePatch(a, { kind: "add", tag: " #Đề   án " }),
        ...makePatch(a, { kind: "pin" }),
        ...makePatch(a, { kind: "library" }),
      },
    },
    {
      id: b.id,
      version: b.version,
      patch: makePatch(b, { kind: "remove", tag: "mau" }),
    },
    { id: c.id, version: c.version, patch: makePatch(c, { kind: "library" }) },
  ];
  const result = await batch(ctx, items, requestId);
  expect(result).toEqual({
    items: [
      { id: a.id, version: 2 },
      { id: b.id, version: 2 },
      { id: c.id, version: 1 },
    ],
  });
  expect(await batch(ctx, items, requestId)).toEqual(result);
  await expect(
    batch(ctx, [{ ...items[0], id: c.id }], requestId),
  ).rejects.toMatchObject({ status: 409, code: "request_conflict" });
  expect(
    await ctx.tx((db) =>
      db.q(
        "select result_ids from operations where user_id=$1 and request_id=$2",
        [db.userId, requestId],
      ),
    ),
  ).toEqual([{ result_ids: result }]);
  expect(await load(ctx, a.id)).toMatchObject({
    tags: [legacy, "Đề án"],
    pinned: true,
    state: "library",
    body_md: a.body_md,
    version: 2,
  });
  expect(await load(ctx, b.id)).toMatchObject({ tags: [], pinned: true });
  expect(await load(ctx, c.id)).toEqual(c);
  expect(await dispatch(ctx, "search", "GET", { q: "de an" })).toMatchObject({
    items: [{ id: a.id }],
  });

  const undo = await batch(ctx, [
    {
      ...result.items[0],
      patch: { tags: a.tags, pinned: a.pinned, state: a.state },
    },
    { ...result.items[1], patch: { tags: b.tags } },
  ]);
  expect(undo.items).toEqual([
    { id: a.id, version: 3 },
    { id: b.id, version: 3 },
  ]);
  expect(await batch(ctx, items, requestId)).toEqual(result);
  for (const note of [a, b])
    expect(await load(ctx, note.id)).toEqual({
      ...note,
      version: 3,
      updated_at: expect.any(String),
    });
  expect(await dispatch(ctx, "search", "GET", { q: "de an" })).toMatchObject({
    total: 0,
  });
});

it("rolls back a stale undo even if the stale item itself needs no changes", async () => {
  const ctx = context(await newUser());
  const notes = await ctx.tx(async (db) => [
    await saveNote(db, { title: "A" }),
    await saveNote(db, { title: "B" }),
  ]);
  const { items } = await batch(
    ctx,
    notes.map(({ id, version }) => ({ id, version, patch: { pinned: true } })),
  );
  const edited = await ctx.tx((db) =>
    saveNote(db, { version: items[1].version, pinned: false }, items[1].id),
  );
  const requestId = crypto.randomUUID();
  const undo = items.map((item) => ({ ...item, patch: { pinned: false } }));
  await expect(batch(ctx, undo, requestId)).rejects.toMatchObject({
    status: 409,
    code: "conflict",
  });
  expect(await load(ctx, items[0].id)).toMatchObject({
    pinned: true,
    version: 2,
  });
  expect(await load(ctx, edited.id)).toEqual(edited);
  undo[1].version = edited.version;
  expect(await batch(ctx, undo, requestId)).toEqual({
    items: [
      { id: items[0].id, version: 3 },
      { id: edited.id, version: edited.version },
    ],
  });
});

it("isolates ownership and refuses missing or trashed targets even with empty patches", async () => {
  const ctx = context(await newUser());
  const other = context(await newUser());
  const a = await ctx.tx((db) => saveNote(db, { title: "A" }));
  const trash = await ctx.tx(async (db) => {
    const note = await saveNote(db, { title: "B" });
    return saveNote(db, { version: note.version, deleted_at: true }, note.id);
  });
  const secret = await other.tx((db) => saveNote(db, { title: "Riêng" }));
  const first = { id: a.id, version: a.version, patch: { pinned: true } };
  for (const id of [secret.id, crypto.randomUUID()]) {
    await expect(
      batch(ctx, [first, { id, version: 1, patch: {} }]),
    ).rejects.toMatchObject({ status: 404 });
    expect(await load(ctx, a.id)).toEqual(a);
  }
  await expect(
    batch(ctx, [first, { id: trash.id, version: trash.version, patch: {} }]),
  ).rejects.toMatchObject({ status: 409 });
  expect(await load(ctx, a.id)).toEqual(a);
  expect(await load(ctx, trash.id)).toEqual(trash);
  expect(await load(other, secret.id)).toEqual(secret);
});

it("protects noncanonical tags against irreversible cleanup but still allows pin and move", async () => {
  const ctx = context(await newUser());
  const original = ["Mẫu", "mau", "#Cũ"];
  const [note] = await ctx.tx((db) =>
    db.q<Revision>(
      "insert into notes(user_id,title,tags) values($1,'Cũ',$2) returning id,version",
      [db.userId, original],
    ),
  );
  await expect(
    batch(ctx, [{ ...note, patch: { tags: [...original, "Mới"] } }]),
  ).rejects.toMatchObject({
    status: 409,
    message: expect.stringContaining("chuẩn hóa"),
  });
  await batch(ctx, [
    { ...note, patch: { tags: original, pinned: true, state: "library" } },
  ]);
  expect(await load(ctx, note.id)).toMatchObject({
    pinned: true,
    state: "library",
    version: 2,
    tags: original,
  });
});

it("accepts 20 unique notes, skips normalized no-ops and rejects invalid or ambiguous input", async () => {
  const ctx = context(await newUser());
  const rows = await ctx.tx((db) =>
    db.q<Revision>(
      "insert into notes(user_id,title,tags) select $1,'N'||i,array['Đỏ'] " +
        "from generate_series(1,21) i returning id,version",
      [db.userId],
    ),
  );
  const items = rows.map((row) => ({
    ...row,
    patch: { tags: [" #Đỏ ", "do"] },
  }));
  expect(await batch(ctx, items.slice(0, 20))).toEqual({
    items: rows.slice(0, 20),
  });
  const first = { ...rows[0], patch: { pinned: true } };
  const invalid = [
    {},
    { items: [] },
    { items },
    { items: [first], user_id: ctx.userId },
    { items: [first, first] },
    { items: [first, { ...first, id: first.id.toUpperCase(), version: 2 }] },
    { items: [{ ...first, id: "x" }] },
    { items: [{ ...first, version: 0 }] },
    { items: [{ ...first, version: 1.5 }] },
    { items: [{ ...first, version: "1" }] },
    { items: [{ ...first, user_id: ctx.userId }] },
    ...[
      { title: "Khác" },
      { deleted_at: null },
      { pinned: 1 },
      { state: "trash" },
      { tags: [null] },
      { tags: ["x\0"] },
    ].map((patch) => ({ items: [{ ...first, patch }] })),
  ];
  for (const body of invalid)
    await expect(
      dispatch(ctx, "note-batch", "POST", {
        ...body,
        requestId: crypto.randomUUID(),
      }),
    ).rejects.toMatchObject({ status: 400 });
  expect(await load(ctx, first.id)).toMatchObject({
    version: 1,
    pinned: false,
  });
});
