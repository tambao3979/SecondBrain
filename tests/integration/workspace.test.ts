import { readFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import sharp from "sharp";
import { context, pool } from "@/server/db";
import { dispatch } from "@/server/dispatch";
import { newUser } from "./user";
import { reminders, today } from "@/domain/today";
import { mention } from "@/domain/search";
import type { Workspace, Entry, Note, Profile, Task } from "@/domain/model";
const request = () => crypto.randomUUID();
const at = (hm: string) => "2027-03-15T" + hm + ":00+07:00";
const noteBody = { body_md: "Đề án thử riêng: Nguyễn An" };
const post = (u: string, path: string, body: object) =>
  dispatch(context(u), path, "POST", { ...body, requestId: request() });
const patch = (u: string, path: string, body: object) =>
  dispatch(context(u), path, "PATCH", { ...body, requestId: request() });
const snapshot = (u: string, time = "08:10") =>
  dispatch(context(u, at(time)), "workspace", "GET", {}) as Promise<Workspace>;
it("K01 enforces RLS on an unfiltered query, ownership changes, forged user_id and direct access without a session", async () => {
  const a = await newUser(),
    b = await newUser();
  const note = (await post(a, "notes", noteBody)) as Note;
  const bctx = context(b);
  expect(await bctx.tx((db) => db.q("select title from notes"))).toEqual([]);
  expect(
    await bctx.tx((db) =>
      db.q("delete from notes where id=$1 returning id", [note.id]),
    ),
  ).toEqual([]);
  await expect(
    bctx.tx((db) =>
      db.q("insert into notes(user_id,title) values($1,'Sai')", [a]),
    ),
  ).rejects.toMatchObject({ code: "42501" });
  await expect(
    context(a).tx((db) => db.q("update notes set user_id=$1", [b])),
  ).rejects.toMatchObject({ code: "42501" });
  await expect(
    bctx.tx((db) =>
      db.q("insert into tasks(title,note_id) values('Sai',$1)", [note.id]),
    ),
  ).rejects.toMatchObject({ code: "23503" });
  const client = await pool().connect();
  try {
    for (const role of ["anon", "authenticated"])
      for (const table of [
        "notes",
        "profiles",
        "tasks",
        "calendar_entries",
        "operations",
        "analysis_runs",
        "telegram_drafts",
        "attachments",
        "note_links",
        "brain_private.sessions",
        "storage.objects",
      ]) {
        await client.query("begin");
        await client.query("set local role " + role);
        await expect(
          client.query("select * from " + table),
        ).rejects.toMatchObject({ code: "42501" });
        await client.query("rollback");
      }
  } finally {
    client.release();
  }
  expect((await snapshot(a)).notes).toEqual([note]);
});
it("isolates the session role and refuses direct private bucket access even under a broad storage grant", async () => {
  const user = await newUser();
  const client = await pool().connect();
  try {
    await client.query("begin");
    await client.query("set local role brain_server");
    const { rows } = await client.query(
      `select has_table_privilege('public.notes','select') as notes,has_table_privilege('brain_private.sessions','delete') as sessions`,
    );
    expect(rows).toEqual([{ notes: false, sessions: true }]);
    await client.query("set local role brain_app");
    await client.query("select set_config('request.jwt.claim.sub',$1,true)", [
      user,
    ]);
    expect((await client.query("select user_id from profiles")).rows).toEqual([
      { user_id: user },
    ]);
    await client.query("reset role");
    await client.query(`grant usage on schema storage to authenticated,anon;
      grant select,insert on storage.objects to authenticated,anon;
      create policy other_app on storage.objects for all to authenticated,anon using(true) with check(true);
      insert into storage.objects values(gen_random_uuid(),'images'),(gen_random_uuid(),'public-test')`);
    for (const role of ["authenticated", "anon"]) {
      await client.query("set local role " + role);
      expect(
        (await client.query("select bucket_id from storage.objects")).rows,
      ).toEqual([{ bucket_id: "public-test" }]);
      await client.query("savepoint upload");
      await expect(
        client.query(
          "insert into storage.objects values(gen_random_uuid(),'images')",
        ),
      ).rejects.toMatchObject({ code: "42501" });
      await client.query("rollback to savepoint upload");
      await client.query("reset role");
    }
  } finally {
    await client.query("rollback");
    client.release();
  }
});
it("rejects different input on replay and allows retry with reordered JSON; overlapping hours do not overwrite the profile", async () => {
  const a = await newUser(),
    ctx = context(a),
    id = request();
  const saved = await dispatch(ctx, "notes", "POST", {
    ...noteBody,
    title: "Ghi nhanh",
    requestId: id,
  });
  expect(
    await dispatch(ctx, "notes", "POST", {
      requestId: id,
      title: "Ghi nhanh",
      ...noteBody,
    }),
  ).toEqual(saved);
  await expect(
    dispatch(ctx, "notes", "POST", { requestId: id, title: "Khác" }),
  ).rejects.toMatchObject({ status: 409 });
  const { timezone, ...work } = (await snapshot(a)).profile;
  expect(timezone).toBe("Asia/Ho_Chi_Minh");
  work.work_hours[0] = [
    ["09:00", "12:00"],
    ["10:00", "14:00"],
  ];
  await expect(patch(a, "profile", work)).rejects.toMatchObject({
    status: 400,
  });
  work.work_hours[0] = [];
  const next = (await patch(a, "profile", work)) as Profile;
  expect(next.version).toBe(2);
  expect((await snapshot(a)).profile.work_hours[0]).toEqual([]);
  await expect(patch(a, "profile", work)).rejects.toMatchObject({
    status: 409,
  });
});
it("P09 reminders appear at 13:50, persist dismissal, reset on a move and ignore cancelled or done entries", async () => {
  const a = await newUser();
  const item = (await post(a, "calendar", {
    title: "Demo",
    starts_at: at("14:00"),
    ends_at: at("14:30"),
  })) as Entry;
  const alerts = async (t: string) =>
    reminders(await snapshot(a, t)).map((e) => e.title);
  expect(await alerts("13:49")).toEqual([]);
  expect(await alerts("13:50")).toEqual(["Demo"]);
  expect(await alerts("14:00")).toEqual([]);
  const path = "calendar/" + item.id;
  const seen = (await patch(a, path, {
    dismiss: true,
    version: item.version,
  })) as Entry;
  expect(await alerts("13:51")).toEqual([]);
  const moved = (await patch(a, path, {
    version: seen.version,
    starts_at: at("15:00"),
    ends_at: at("15:30"),
  })) as Entry;
  expect(await alerts("14:50")).toEqual(["Demo"]);
  await patch(a, path, { version: moved.version, cancel: true });
  expect(await alerts("14:50")).toEqual([]);
  const task = (await post(a, "tasks", {
    title: "Làm slide",
    due_at: at("16:30"),
  })) as Task;
  await post(a, "calendar", {
    task_id: task.id,
    starts_at: at("15:00"),
    ends_at: at("15:30"),
  });
  expect(today(await snapshot(a, "15:30")).missed).toMatchObject([
    { id: task.id },
  ]);
  expect(today(await snapshot(a, "16:31")).late).toMatchObject([
    { id: task.id },
  ]);
  await patch(a, "tasks/" + task.id, { version: task.version, status: "done" });
  expect(await alerts("14:50")).toEqual([]);
});
it("K12 exports UTF-8 Markdown, links, tasks, calendar and readable files for the owner only, never drafts or auth", async () => {
  const a = await newUser(),
    b = await newUser();
  const file = new File(
    [await readFile("tests/fixtures/images/01.png")],
    "01.png",
    { type: "image/png" },
  );
  const src = (await post(a, "attachments", { file })) as {
    noteId: string;
    id: string;
  };
  const note = (await post(a, "notes", {
    body_md:
      noteBody.body_md + " " + mention({ title: "Ảnh mới", id: src.noteId }),
  })) as Note;
  await post(a, "tasks", { title: "Gửi tài liệu", note_id: note.id });
  await post(a, "calendar", {
    title: "Họp",
    note_id: note.id,
    starts_at: at("09:00"),
    ends_at: at("10:00"),
  });
  await context(a).tx((db) => db.q("update profiles set ai_enabled=true"));
  await post(a, "analysis", { attachmentId: src.id, mode: "mock" });
  const extract = async (id: string) =>
    unzipSync(
      new Uint8Array(
        await (
          (await dispatch(context(id), "export", "GET", {})) as Response
        ).arrayBuffer(),
      ),
    );
  await post(b, "notes", { title: "Dữ liệu riêng của B" });
  const files = await extract(a),
    text = (path: string) => strFromU8(files[path]),
    manifest = JSON.parse(text("manifest.json"));
  expect(manifest.counts).toEqual({
    notes: 2,
    links: 1,
    images: 1,
    tasks: 1,
    calendar: 1,
  });
  expect(text("notes/" + note.id + ".md")).toContain(noteBody.body_md);
  expect(JSON.parse(text("links.json"))).toEqual([
    { from_note_id: note.id, to_note_id: src.noteId },
  ]);
  expect(JSON.parse(text("tasks.json"))).toMatchObject([
    { title: "Gửi tài liệu", note_id: note.id },
  ]);
  expect(JSON.parse(text("calendar.json"))).toMatchObject([
    { title: "Họp", note_id: note.id },
  ]);
  expect((await sharp(files[manifest.images[0].path]).metadata()).format).toBe(
    "png",
  );
  for (const path of Object.keys(files).filter(
    (key) => !key.startsWith("images/"),
  ))
    expect(text(path)).not.toMatch(
      /Sao Mai|Dữ liệu riêng của B|token|password|object_path|user_id|api_key|result_json/i,
    );
  const other = await extract(b);
  expect(JSON.parse(strFromU8(other["manifest.json"])).counts).toEqual({
    notes: 1,
    images: 0,
    tasks: 0,
    calendar: 0,
    links: 0,
  });
  expect(other["notes/" + note.id + ".md"]).toBeUndefined();
});
it("P04 measures searching 1,000 notes through the service, preserving ranking, Vietnamese and pagination", async () => {
  const ctx = context(await newUser());
  await ctx.tx((db) =>
    db.q(
      "insert into notes(title,body_md,search_text) select 'Ý tưởng '||i,'Chọn màu xanh','y tuong '||i||' mau xanh' from generate_series(1,1000) as i",
    ),
  );
  const start = performance.now();
  const result = (await dispatch(ctx, "search", "GET", { q: "mau xanh" })) as {
    items: { id: string; snippet: string }[];
  };
  console.info(
    "Tìm trên 1.000 ghi chú:",
    Math.round(performance.now() - start),
    "ms",
  );
  expect(result).toMatchObject({ total: 1000, nextCursor: 20 });
  expect(result.items).toHaveLength(20);
  expect(result.items[0].snippet).toContain("màu xanh");
});
