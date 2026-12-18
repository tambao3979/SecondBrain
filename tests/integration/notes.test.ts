import { expect, it } from "vitest";
import { context } from "@/server/db";
import { notesApi, saveNote } from "@/server/notes";
import { mention } from "@/domain/search";
import { newUser } from "./user";

it("saves by stable identity; preserves both directions through trash, then removes stale backlinks", async () => {
  const ctx = context(await newUser());
  const [a, b] = await ctx.tx(async (db) => [
    await saveNote(db, { title: "Quy chuẩn màu" }),
    await saveNote(db, { title: "Quy chuẩn màu" }),
  ]);
  const source = await ctx.tx((db) =>
    saveNote(db, {
      body_md: "\n  Dự án Sao Mai\n" + mention(b) + " " + mention(b),
      tags: ["Mẫu", "mau", " #Mẫu "],
    }),
  );
  expect(source).toMatchObject({
    title: "Dự án Sao Mai",
    tags: ["Mẫu"],
    state: "inbox",
    version: 1,
  });
  const links = () =>
    ctx.tx((db) =>
      db.q(
        "select from_note_id,to_note_id from note_links where from_note_id=$1",
        [source.id],
      ),
    );
  const expected = [{ from_note_id: source.id, to_note_id: b.id }];
  expect(await links()).toEqual(expected);
  const renamed = await ctx.tx((db) =>
    saveNote(
      db,
      { title: "Bảng màu", state: "library", version: b.version },
      b.id,
    ),
  );
  expect(renamed.id).not.toBe(a.id);
  const search = () =>
    ctx.tx((db) =>
      notesApi(db, "search", "GET", { q: "bang mau", state: "library" }),
    );
  expect(await search()).toMatchObject({ items: [{ id: b.id }] });
  const trash = await ctx.tx((db) =>
    saveNote(db, { version: renamed.version, deleted_at: true }, b.id),
  );
  expect(await search()).toMatchObject({ items: [] });
  await ctx.tx((db) =>
    notesApi(db, "notes/" + b.id, "PATCH", {
      version: trash.version,
      deleted_at: null,
    }),
  );
  expect(await search()).toMatchObject({ items: [{ id: b.id }] });
  expect(await links()).toEqual(expected);
  await ctx.tx((db) =>
    saveNote(
      db,
      { version: source.version, body_md: mention(source) },
      source.id,
    ),
  );
  expect(await links()).toEqual([]);
});

it("rejects stale clients, forged owners and unsafe source URLs without changing indexed content", async () => {
  const ctx = context(await newUser());
  const note = await ctx.tx((db) => saveNote(db, { body_md: "Bản đầu" }));
  const latest = await ctx.tx((db) =>
    saveNote(
      db,
      { version: 1, body_md: "Quyết định dùng mẫu màu xanh", pinned: true },
      note.id,
    ),
  );
  await expect(
    ctx.tx((db) => saveNote(db, { version: 1, body_md: "lost" }, note.id)),
  ).rejects.toMatchObject({ status: 409, extra: { latest } });
  await expect(
    ctx.tx((db) =>
      saveNote(
        db,
        { version: latest.version, source_url: "javascript:alert(1)" },
        note.id,
      ),
    ),
  ).rejects.toMatchObject({ status: 400 });
  await expect(
    ctx.tx((db) =>
      saveNote(
        db,
        { version: latest.version, user_id: crypto.randomUUID() },
        note.id,
      ),
    ),
  ).rejects.toMatchObject({ name: "ZodError" });
  expect(
    await ctx.tx((db) => notesApi(db, "search", "GET", { q: "mau mau xanh" })),
  ).toMatchObject({
    items: [{ id: note.id, snippet: "Quyết định dùng mẫu màu xanh" }],
  });
});

it("never exposes another account via search, a stale edit, or a guessed link ID", async () => {
  const owner = context(await newUser());
  const other = context(await newUser());
  const secret = await owner.tx((db) =>
    saveNote(db, { body_md: "Đề án riêng" }),
  );
  expect(
    await other.tx((db) => notesApi(db, "search", "GET", { q: "de an" })),
  ).toMatchObject({ total: 0, items: [] });
  await expect(
    other.tx((db) => notesApi(db, "notes/" + secret.id, "GET", {})),
  ).rejects.toMatchObject({ status: 404 });
  await expect(
    other.tx((db) => saveNote(db, { version: 42, title: "x" }, secret.id)),
  ).rejects.toMatchObject({ status: 404 });
  await other.tx((db) =>
    saveNote(db, { body_md: mention({ id: secret.id, title: "trang khác" }) }),
  );
  expect(
    await owner.tx((db) =>
      db.q("select id from note_links where to_note_id=$1", [secret.id]),
    ),
  ).toEqual([]);
  expect(await other.tx((db) => db.q("select id from note_links"))).toEqual([]);
});
