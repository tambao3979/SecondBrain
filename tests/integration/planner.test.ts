import { randomUUID } from "node:crypto";
import type { QueryResultRow } from "pg";
import { expect, it } from "vitest";
import type { Entry, Task } from "@/domain/model";
import type { PlanRequest, Preview } from "@/domain/planner";
import { context } from "@/server/db";
import { dispatch } from "@/server/dispatch";
import type { Context } from "@/server/core";
import { newUser } from "./user";

const at = (hm: string) => new Date(`2027-03-15T${hm}:00+07:00`).toISOString();
const draft = {
  title: "Cuộc gọi",
  starts_at: at("10:00"),
  ends_at: at("10:30"),
  note_id: null,
};
const preview = (ctx: Context, request: PlanRequest) =>
  dispatch(ctx, "planner/preview", "POST", request) as Promise<Preview>;
const apply = (
  ctx: Context,
  request: PlanRequest,
  previewId: string,
  requestId = randomUUID(),
) => dispatch(ctx, "planner/apply", "POST", { request, previewId, requestId });
const entries = (ctx: Context) =>
  ctx.tx((db) =>
    db.q<Entry>(
      "select * from calendar_entries where user_id=$1 and cancelled_at is null order by starts_at",
      [db.userId],
    ),
  );

async function setup() {
  const ctx = context(await newUser(), at("08:10"));
  const task = (await dispatch(ctx, "tasks", "POST", {
    requestId: randomUUID(),
    title: "Chuẩn bị slide",
    duration_min: 60,
    priority: 2,
    due_at: at("12:00"),
    note_id: null,
  })) as Task;
  await dispatch(ctx, "calendar", "POST", {
    requestId: randomUUID(),
    title: "Họp",
    starts_at: at("09:00"),
    ends_at: at("10:00"),
    note_id: null,
  });
  const request: PlanRequest = { days: 1, taskIds: [task.id], mode: "new" };
  const replan: PlanRequest = { ...request, mode: "replan", draft };
  const plan = await preview(ctx, request);
  return { ctx, request, replan, plan, task };
}

it("cancel is read-only; replay and a competing tab cannot duplicate a block; apply both changes together", async () => {
  const { ctx, request, replan, plan, task } = await setup();
  expect(plan.additions).toMatchObject([
    { task_id: task.id, starts_at: at("10:00"), ends_at: at("11:00") },
  ]);
  expect(await entries(ctx)).toMatchObject([{ title: "Họp" }]);
  const id = randomUUID();
  const results = await Promise.allSettled([
    apply(ctx, request, plan.previewId, id),
    apply(ctx, request, plan.previewId, id),
  ]);
  expect(results[0].status).toBe("fulfilled");
  expect(results[1]).toEqual(results[0]);
  await expect(apply(ctx, request, plan.previewId)).rejects.toMatchObject({
    status: 409,
  });
  const before = await entries(ctx);
  expect(results[0]).toEqual({
    status: "fulfilled",
    value: { entryIds: [before[1].id] },
  });
  expect(before).toMatchObject([
    { title: "Họp" },
    { task_id: task.id, locked: false },
  ]);
  const next = await preview(ctx, replan);
  expect(next.moves).toMatchObject([
    { entryId: before[1].id, starts_at: at("10:30"), ends_at: at("11:30") },
  ]);
  expect(await entries(ctx)).toEqual(before);
  const race = await Promise.allSettled([
    apply(ctx, replan, next.previewId),
    apply(ctx, replan, next.previewId),
  ]);
  expect(race.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
  expect(await entries(ctx)).toMatchObject([
    { title: "Họp" },
    { ...draft, kind: "event" },
    {
      task_id: task.id,
      starts_at: at("10:30"),
      ends_at: at("11:30"),
      dismissed_at: null,
    },
  ]);
});

it("rejects a stale preview even if another tab only changes metadata", async () => {
  const { ctx, request, plan } = await setup();
  for (const query of [
    "update profiles set reminder_min=15 where user_id=$1",
    "update tasks set title='Slide mới' where user_id=$1",
    "update calendar_entries set title='Họp mới' where user_id=$1",
  ]) {
    const current = await preview(ctx, request);
    expect(current.additions[0].starts_at).toEqual(plan.additions[0].starts_at);
    await ctx.tx((db) => db.q(query, [db.userId]));
    await expect(apply(ctx, request, current.previewId)).rejects.toMatchObject({
      status: 409,
    });
  }
  expect(await entries(ctx)).toMatchObject([{ title: "Họp mới" }]);
});

it("rejects changed inputs, cross-owner IDs and elapsed starts", async () => {
  const { ctx, request, plan, replan } = await setup();
  await expect(
    apply(ctx, { ...request, days: 7 }, plan.previewId),
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    apply(context(ctx.userId, at("10:01")), request, plan.previewId),
  ).rejects.toMatchObject({ status: 409 });
  const other = context(await newUser(), ctx.now);
  await expect(preview(other, request)).rejects.toMatchObject({ status: 404 });
  const note = (await dispatch(other, "notes", "POST", {
    body_md: "Riêng",
    requestId: randomUUID(),
  })) as { id: string };
  await expect(
    preview(ctx, { ...replan, draft: { ...draft, note_id: note.id } }),
  ).rejects.toMatchObject({ status: 404 });
  expect(await entries(ctx)).toMatchObject([{ title: "Họp" }]);
});

it("a lock applied after preview prevents both the draft and the move", async () => {
  const { ctx, request, replan, plan } = await setup();
  await apply(ctx, request, plan.previewId);
  const stale = await preview(ctx, replan);
  const block = (await entries(ctx))[1];
  await dispatch(ctx, `calendar/${block.id}`, "PATCH", {
    locked: true,
    version: block.version,
    requestId: randomUUID(),
  });
  await expect(apply(ctx, replan, stale.previewId)).rejects.toMatchObject({
    status: 409,
  });
  const locked = await preview(ctx, replan);
  expect(locked.canApply).toBe(false);
  await expect(apply(ctx, replan, locked.previewId)).rejects.toMatchObject({
    status: 409,
  });
  expect(await entries(ctx)).toMatchObject([
    { title: "Họp" },
    { id: block.id, locked: true, starts_at: at("10:00") },
  ]);
});

it("a failure during replacement rolls back the original block and operation; same request can retry", async () => {
  const { ctx, request, replan, plan } = await setup();
  await apply(ctx, request, plan.previewId);
  const before = await entries(ctx);
  const next = await preview(ctx, replan);
  const requestId = randomUUID();
  const failing: Context = {
    ...ctx,
    tx: (work) =>
      ctx.tx((db) =>
        work({
          ...db,
          async q<T extends QueryResultRow>(sql: string, params?: unknown[]) {
            const rows = await db.q<T>(sql, params);
            if (/insert into calendar_entries/i.test(sql))
              throw new Error("injected failure");
            return rows;
          },
        }),
      ),
  };
  await expect(
    apply(failing, replan, next.previewId, requestId),
  ).rejects.toThrow("injected failure");
  expect(await entries(ctx)).toEqual(before);
  await apply(ctx, replan, next.previewId, requestId);
  expect(await entries(ctx)).toMatchObject([
    { title: "Họp" },
    draft,
    { starts_at: at("10:30") },
  ]);
});
