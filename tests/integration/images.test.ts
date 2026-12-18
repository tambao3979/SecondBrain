import { readFile, mkdir, rename, rmdir } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { newUser } from "./user";
import { context } from "@/server/db";
import type { Body, Context } from "@/server/core";
import type { Draft, Confirmation, Applied } from "@/domain/vision";
import { imagesApi, confirmApi, readImage } from "@/server/images";
import { saveNote } from "@/server/notes";
import { saveEntry } from "@/server/calendar";

const requestId = () => crypto.randomUUID();
async function uploadBody(name: string) {
  const raw = await readFile("tests/fixtures/images/" + name);
  const type = name.endsWith("webp")
    ? "image/webp"
    : name.endsWith("jpg")
      ? "image/jpeg"
      : "image/png";
  return { requestId: requestId(), file: new File([raw], name, { type }) };
}
const post = (ctx: Context, path: string, body: Body) =>
  imagesApi(ctx, path, "POST", body);
const upload = (ctx: Context, body: Body) =>
  post(ctx, "attachments", body) as Promise<{
    id: string;
    noteId: string;
    duplicate: boolean;
  }>;
const analyze = (ctx: Context, attachmentId: string, key = requestId()) =>
  post(ctx, "analysis", {
    mode: "mock",
    attachmentId,
    requestId: key,
  }) as Promise<{ id: string; status: string }>;
const confirm = (ctx: Context, runId: string, body: Confirmation) =>
  ctx.tx((db) =>
    confirmApi(db, "analysis/" + runId + "/confirm", "POST", body),
  ) as Promise<Applied>;
async function proposal(ctx: Context, id: string): Promise<Confirmation> {
  const [row] = await ctx.tx((db) =>
    db.q<{ result_json: Draft }>(
      "select result_json from analysis_runs where id=$1",
      [id],
    ),
  );
  const d = row.result_json;
  return {
    noteVersion: 1,
    edited: d,
    zoneChecked: false,
    selected: {
      title: true,
      text: true,
      description: true,
      summary: true,
      tags: d.tags.map(() => true),
      decisions: d.decisions.map(() => true),
      tasks: d.tasks.map(() => true),
      events: d.events.map(() => true),
    },
  };
}
async function account() {
  const ctx = context(await newUser());
  await ctx.tx((db) =>
    db.q("update profiles set ai_enabled=true where user_id=$1", [db.userId]),
  );
  return ctx;
}
beforeEach(() => {
  if (!process.env.DEMO_DIR)
    throw new Error("Image tests require isolated demo storage");
  vi.stubEnv("VISION_MODE", "mock");
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("No outbound requests");
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("isolates files, duplicate detection, draft visibility and exactly-once approval", async () => {
  const a = await account(),
    b = await account(),
    first = await uploadBody("01.png");
  const source = await upload(a, first);
  expect(await upload(a, first)).toEqual(source);
  expect(await upload(a, await uploadBody("10.png"))).toEqual({
    ...source,
    duplicate: true,
  });
  await expect(
    upload(a, { ...(await uploadBody("02.png")), requestId: first.requestId }),
  ).rejects.toMatchObject({ status: 409 });
  const other = await upload(b, first);
  expect(other.id).not.toBe(source.id);
  await expect(
    upload(b, { ...(await uploadBody("02.png")), noteId: source.noteId }),
  ).rejects.toMatchObject({ status: 404 });
  const file = "attachments/" + source.id;
  await expect(imagesApi(b, file, "GET", {})).rejects.toMatchObject({
    status: 404,
  });
  const response = (await imagesApi(a, file, "GET", {})) as Response;
  expect(response.headers.get("Content-Type")).toBe("image/png");
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  expect(new Uint8Array(await response.arrayBuffer()).slice(0, 4)).toEqual(
    Uint8Array.of(137, 80, 78, 71),
  );
  await expect(analyze(b, source.id)).rejects.toMatchObject({ status: 404 });
  const key = requestId(),
    run = await analyze(a, source.id, key);
  expect(await analyze(a, source.id, key)).toMatchObject({
    id: run.id,
    status: "draft",
  });
  const data = await proposal(a, run.id);
  await expect(confirm(b, run.id, data)).rejects.toMatchObject({ status: 404 });
  const state = () =>
    a.tx((db) =>
      db.q(`select (select count(*)::int from notes where search_text like '%mau mau xanh%') as matches,
 (select count(*)::int from tasks) as tasks,(select count(*)::int from calendar_entries) as events`),
    );
  expect(await state()).toEqual([{ matches: 0, tasks: 0, events: 0 }]);
  data.edited.tasks[0].title = "Soạn slide";
  const [left, right] = await Promise.all([
    confirm(a, run.id, data),
    confirm(a, run.id, data),
  ]);
  expect(left).toEqual(right);
  expect(await state()).toEqual([{ matches: 1, tasks: 1, events: 1 }]);
  expect(
    await a.tx((db) =>
      db.q("select title,duration_min,due_at,note_id from tasks where id=$1", [
        left.taskIds[0],
      ]),
    ),
  ).toEqual([
    {
      title: "Soạn slide",
      duration_min: 60,
      due_at: "2027-03-15T05:00:00.000Z",
      note_id: source.noteId,
    },
  ]);
  expect(
    await a.tx((db) =>
      db.q(
        "select starts_at,ends_at,note_id from calendar_entries where id=$1",
        [left.eventIds[0]],
      ),
    ),
  ).toEqual([
    {
      starts_at: "2027-03-15T07:00:00.000Z",
      ends_at: "2027-03-15T08:00:00.000Z",
      note_id: source.noteId,
    },
  ]);
  expect(
    await a.tx((db) => db.q("select status,result_json from analysis_runs")),
  ).toEqual([{ status: "applied", result_json: null }]);
});

it("keeps review pending after version, missing time and schedule conflicts; accepts partial approval", async () => {
  const ctx = await account(),
    source = await upload(ctx, await uploadBody("01.png"));
  const run = await analyze(ctx, source.id),
    data = await proposal(ctx, run.id);
  await ctx.tx((db) =>
    saveNote(db, { version: 1, body_md: "Ghi trước" }, source.noteId),
  );
  await expect(confirm(ctx, run.id, data)).rejects.toMatchObject({
    status: 409,
  });
  data.noteVersion = 2;
  data.edited.events[0].endLocal = null;
  await expect(confirm(ctx, run.id, data)).rejects.toMatchObject({
    status: 400,
  });
  data.edited.events[0].endLocal = "2027-03-15T15:00";
  await ctx.tx((db) =>
    saveEntry(db, {
      title: "Trùng",
      starts_at: "2027-03-15T07:15:00.000Z",
      ends_at: "2027-03-15T07:45:00.000Z",
      note_id: null,
    }),
  );
  await expect(confirm(ctx, run.id, data)).rejects.toMatchObject({
    status: 409,
  });
  expect(await ctx.tx((db) => db.q("select id from tasks"))).toEqual([]);
  expect(await ctx.tx((db) => db.q("select body_md from notes"))).toEqual([
    { body_md: "Ghi trước" },
  ]);
  expect(
    await ctx.tx((db) => db.q("select status from analysis_runs")),
  ).toEqual([{ status: "draft" }]);
  data.selected.events[0] = false;
  data.selected.tags = [false, true];
  const result = await confirm(ctx, run.id, data);
  expect(result.eventIds).toEqual([]);
  expect(await ctx.tx((db) => db.q("select tags,body_md from notes"))).toEqual([
    { tags: ["demo"], body_md: expect.stringContaining("Ghi trước") },
  ]);
});

it("accounts for ten analyses; duplicate image, no default consent and no writes on dismissal", async () => {
  const ctx = await account();
  await ctx.tx((db) => db.q("update profiles set ai_enabled=false"));
  const first = await upload(ctx, await uploadBody("01.png"));
  await expect(analyze(ctx, first.id)).rejects.toMatchObject({ status: 403 });
  await ctx.tx((db) => db.q("update profiles set ai_enabled=true"));
  for (const name of [
    "01.png",
    "02.png",
    "03.png",
    "04.png",
    "05.png",
    "06.jpg",
    "07.png",
    "08.webp",
    "09.png",
    "10.png",
  ]) {
    const source = await upload(ctx, await uploadBody(name));
    const run = await analyze(ctx, source.id);
    expect(run.status).toBe("draft");
    await ctx.tx((db) =>
      confirmApi(db, "analysis/" + run.id + "/dismiss", "POST", {}),
    );
  }
  await expect(analyze(ctx, first.id)).rejects.toMatchObject({ status: 429 });
  expect(
    await ctx.tx((db) =>
      db.q("select distinct status,result_json from analysis_runs"),
    ),
  ).toEqual([{ status: "dismissed", result_json: null }]);
  expect(
    await ctx.tx((db) => db.q("select distinct body_md from notes")),
  ).toEqual([{ body_md: "" }]);
  expect(fetch).not.toHaveBeenCalled();
});

it("replays failed analysis without sending again and preserves its ready source", async () => {
  const ctx = await account(),
    source = await upload(ctx, await uploadBody("01.png"));
  const root = process.env.DEMO_DIR!,
    key = requestId();
  vi.stubEnv("DEMO_DIR", join(root, "offline"));
  await expect(analyze(ctx, source.id, key)).rejects.toMatchObject({
    code: "storage",
  });
  vi.stubEnv("DEMO_DIR", root);
  expect(await analyze(ctx, source.id, key)).toMatchObject({
    status: "failed",
    error_code: "storage",
  });
  expect(await ctx.tx((db) => db.q("select state from attachments"))).toEqual([
    { state: "ready" },
  ]);
  expect(
    await ctx.tx((db) => db.q("select status,result_json from analysis_runs")),
  ).toEqual([{ status: "failed", result_json: null }]);
  expect(await analyze(ctx, source.id)).toMatchObject({ status: "draft" });
});

it("compensates interrupted storage without an empty note and reuses the same request", async () => {
  const ctx = await account(),
    body = await uploadBody("03.png");
  const root = process.env.DEMO_DIR!;
  // Point at a file so neither the storage write nor its cleanup can succeed.
  vi.stubEnv(
    "DEMO_DIR",
    join(process.cwd(), "tests", "fixtures", "images", "03.png"),
  );
  await expect(upload(ctx, body)).rejects.toMatchObject({ code: "storage" });
  expect(
    await ctx.tx((db) =>
      db.q("select id from notes union all select id from attachments"),
    ),
  ).toEqual([]);
  vi.stubEnv("DEMO_DIR", root);
  const source = await upload(ctx, body);
  expect(await upload(ctx, body)).toEqual(source);
  expect(await ctx.tx((db) => db.q("select id from attachments"))).toEqual([
    { id: source.id },
  ]);
});
it("retains deletion handles through file errors, retries and preserves independent work", async () => {
  const ctx = await account(),
    source = await upload(ctx, await uploadBody("01.png"));
  const run = await analyze(ctx, source.id);
  await confirm(ctx, run.id, await proposal(ctx, run.id));
  const path = "notes/" + source.noteId + "/purge",
    key = ctx.userId + "/" + source.id;
  await expect(
    post(ctx, path, { requestId: requestId(), version: 2 }),
  ).rejects.toMatchObject({ status: 404 });
  const trashed = await ctx.tx(async (db) => {
    const other = await saveNote(db, { title: "Nguồn" });
    await db.q(
      "insert into note_links(from_note_id,to_note_id) values ($1,$2),($2,$1)",
      [other.id, source.noteId],
    );
    return saveNote(db, { version: 2, deleted_at: true }, source.noteId);
  });
  const body = { requestId: requestId(), version: trashed.version };
  const file = join(process.env.DEMO_DIR!, "images", key);
  await rename(file, file + ".backup");
  await mkdir(file);
  try {
    await expect(post(ctx, path, body)).rejects.toMatchObject({
      code: "storage",
    });
    expect(await ctx.tx((db) => db.q("select state from attachments"))).toEqual(
      [{ state: "deleting" }],
    );
  } finally {
    await rmdir(file);
    await rename(file + ".backup", file);
  }
  expect(await post(ctx, path, body)).toEqual({ id: source.noteId });
  expect(await post(ctx, path, body)).toEqual({ id: source.noteId });
  await expect(readImage(key)).rejects.toMatchObject({ code: "storage" });
  await ctx.tx(async (db) => {
    expect(
      await db.q("select id from notes where id=$1", [source.noteId]),
    ).toEqual([]);
    expect(
      await db.q(
        "select id from attachments union all select id from analysis_runs union all select id from note_links",
      ),
    ).toEqual([]);
    expect(
      await db.q(
        "select note_id from tasks union all select note_id from calendar_entries",
      ),
    ).toEqual([{ note_id: null }, { note_id: null }]);
  });
});
