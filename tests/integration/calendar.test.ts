import { describe, expect, it } from "vitest";
import { calendarApi, saveEntry, saveTask } from "@/server/calendar";
import { context } from "@/server/db";
import { newUser } from "./user";

const now = "2027-03-15T01:10:00.000Z";
const at = (time: string) => `2027-03-15T${time}:00+07:00`;
const appointment = {
  title: "Họp dự án",
  starts_at: at("09:00"),
  ends_at: at("10:00"),
};
const work = { title: "Chuẩn bị slide", duration_min: 60, due_at: at("12:00") };
const day = { from: at("00:00"), to: "2027-03-16T00:00:00+07:00" };

describe("tasks and calendar transactions", () => {
  it("links notes within one account only; a deadline does not reserve time", async () => {
    const a = context(await newUser(), now),
      b = context(await newUser(), now);
    const [source] = await a.tx((db) =>
      db.q<{ id: string }>(
        "insert into notes(title) values ('Màu xanh') returning id",
      ),
    );
    const task = await a.tx((db) =>
      saveTask(db, { ...work, note_id: source.id }),
    );
    expect(task.note_id).toBe(source.id);
    await a.tx((db) =>
      saveTask(db, { version: task.version, due_at: at("11:00") }, task.id),
    );
    expect(await a.tx((db) => calendarApi(db, "calendar", "GET", day))).toEqual(
      { entries: [] },
    );
    await expect(
      b.tx((db) => saveTask(db, { ...work, note_id: source.id })),
    ).rejects.toMatchObject({ code: "note_not_found" });
    await expect(
      b.tx((db) => saveEntry(db, { ...appointment, note_id: source.id })),
    ).rejects.toMatchObject({ code: "note_not_found" });
    await expect(
      b.tx((db) => saveEntry(db, { ...appointment, task_id: task.id })),
    ).rejects.toMatchObject({ code: "task_not_found" });
    const block = await a.tx((db) =>
      saveEntry(db, { ...appointment, task_id: task.id }),
    );
    expect(block).toMatchObject({
      title: work.title,
      note_id: source.id,
      locked: true,
      kind: "block",
    });
    expect(await b.tx((db) => calendarApi(db, "calendar", "GET", day))).toEqual(
      { entries: [] },
    );
    await expect(
      b.tx((db) =>
        saveEntry(db, { version: block.version, cancel: true }, block.id),
      ),
    ).rejects.toMatchObject({ status: 404 });
    expect(await b.tx((db) => saveEntry(db, appointment))).toMatchObject({
      title: appointment.title,
    });
  });

  it("refuses invalid lengths, nonabsolute time and inconsistent task references", async () => {
    const a = context(await newUser(), now);
    for (const duration_min of [0, 14, 16, 15.5, 481, 495]) {
      await expect(
        a.tx((db) => saveTask(db, { ...work, duration_min })),
      ).rejects.toMatchObject({ status: 400 });
    }
    const task = await a.tx((db) => saveTask(db, work));
    for (const patch of [
      { ends_at: at("09:00") },
      { ends_at: at("08:59") },
      { starts_at: "2027-03-15T09:00" },
      { kind: "event", task_id: task.id },
      { kind: "block" },
      { task_id: task.id, ends_at: at("09:45") },
    ])
      await expect(
        a.tx((db) => saveEntry(db, { ...appointment, ...patch })),
      ).rejects.toMatchObject({ status: 400 });
    await expect(
      a.tx((db) =>
        saveEntry(db, {
          task_id: task.id,
          starts_at: at("11:01"),
          ends_at: at("12:01"),
        }),
      ),
    ).rejects.toMatchObject({ code: "after_due" });
  });

  it("serializes two tabs and permits half-open adjacency, not overlap", async () => {
    const a = context(await newUser(), now);
    const results = await Promise.allSettled(
      [1, 2].map(() => a.tx((db) => saveEntry(db, appointment))),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find((r) => r.status === "rejected")).toMatchObject({
      reason: { status: 409, code: "overlap" },
    });
    await expect(
      a.tx((db) =>
        saveEntry(db, {
          ...appointment,
          starts_at: at("09:45"),
          ends_at: at("10:15"),
        }),
      ),
    ).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining(appointment.title),
    });
    const second = await a.tx((db) =>
      saveEntry(db, {
        ...appointment,
        starts_at: at("10:00"),
        ends_at: at("11:00"),
      }),
    );
    await expect(
      a.tx((db) =>
        saveEntry(
          db,
          { version: second.version, starts_at: at("09:59") },
          second.id,
        ),
      ),
    ).rejects.toMatchObject({ code: "overlap" });
    await a.tx((db) =>
      saveEntry(db, { version: second.version, cancel: true }, second.id),
    );
    await a.tx((db) =>
      saveEntry(db, {
        ...appointment,
        starts_at: at("10:00"),
        ends_at: at("11:00"),
      }),
    );
  });

  it("returns crossing intervals once and handles the local midnight boundary", async () => {
    const a = context(await newUser(), now);
    const next = { from: day.to, to: "2027-03-17T00:00:00+07:00" };
    const midnight = await a.tx((db) =>
      saveEntry(db, {
        ...appointment,
        starts_at: at("23:45"),
        ends_at: "2027-03-16T00:15:00+07:00",
      }),
    );
    const early = await a.tx((db) =>
      saveEntry(db, {
        ...appointment,
        starts_at: midnight.ends_at,
        ends_at: "2027-03-16T01:00:00+07:00",
      }),
    );
    expect(await a.tx((db) => calendarApi(db, "calendar", "GET", day))).toEqual(
      { entries: [midnight] },
    );
    expect(
      await a.tx((db) => calendarApi(db, "calendar", "GET", next)),
    ).toEqual({ entries: [midnight, early] });
    expect(
      await a.tx((db) =>
        calendarApi(db, "calendar", "GET", { from: day.from, to: next.to }),
      ),
    ).toEqual({ entries: [midnight, early] });
  });

  it("retains a dismissal for title edits, resets it on move and rejects stale dismissals", async () => {
    const a = context(await newUser(), now);
    const event = await a.tx((db) => saveEntry(db, appointment));
    const seen = await a.tx((db) =>
      saveEntry(db, { version: event.version, dismiss: true }, event.id),
    );
    expect(seen.dismissed_at).toBe(now);
    const renamed = await a.tx((db) =>
      saveEntry(db, { version: seen.version, title: "Họp mới" }, seen.id),
    );
    expect(renamed.dismissed_at).toBe(now);
    const moved = await a.tx((db) =>
      saveEntry(
        db,
        {
          version: renamed.version,
          starts_at: at("15:00"),
          ends_at: at("16:00"),
        },
        seen.id,
      ),
    );
    expect(moved.dismissed_at).toBeNull();
    await expect(
      a.tx((db) =>
        saveEntry(db, { version: renamed.version, dismiss: true }, seen.id),
      ),
    ).rejects.toMatchObject({ code: "stale" });
  });

  it("keeps the old block until removal is confirmed against its current version", async () => {
    const a = context(await newUser(), now);
    const task = await a.tx((db) => saveTask(db, work));
    const block = await a.tx((db) =>
      saveEntry(db, { ...appointment, task_id: task.id }),
    );
    await expect(
      a.tx((db) =>
        saveEntry(db, {
          starts_at: at("10:00"),
          ends_at: at("11:00"),
          task_id: task.id,
        }),
      ),
    ).rejects.toMatchObject({ code: "already_scheduled" });
    for (const change of [{ duration_min: 45 }, { due_at: at("09:45") }]) {
      await expect(
        a.tx((db) =>
          saveTask(db, { version: task.version, ...change }, task.id),
        ),
      ).rejects.toMatchObject({ code: "block_conflict" });
    }
    const unlocked = await a.tx((db) =>
      saveEntry(db, { version: block.version, locked: false }, block.id),
    );
    expect(unlocked.locked).toBe(false);
    const moved = await a.tx((db) =>
      saveEntry(
        db,
        {
          version: unlocked.version,
          starts_at: at("11:00"),
          ends_at: at("12:00"),
        },
        block.id,
      ),
    );
    expect(moved.locked).toBe(true);
    const patch = { version: task.version, duration_min: 45 };
    await expect(
      a.tx((db) =>
        saveTask(
          db,
          { ...patch, remove_block: { id: block.id, version: block.version } },
          task.id,
        ),
      ),
    ).rejects.toMatchObject({ code: "stale" });
    const changed = await a.tx((db) =>
      saveTask(
        db,
        { ...patch, remove_block: { id: block.id, version: moved.version } },
        task.id,
      ),
    );
    expect(changed).toMatchObject({
      status: "open",
      duration_min: 45,
      due_at: task.due_at,
    });
    expect(await a.tx((db) => calendarApi(db, "calendar", "GET", day))).toEqual(
      { entries: [] },
    );
  });

  it.each(["done", "cancelled"])(
    "releases future blocks for status %s, permits reopening and unscheduling",
    async (status) => {
      const a = context(await newUser(), now);
      const task = await a.tx((db) => saveTask(db, work));
      const body = { ...appointment, task_id: task.id };
      await a.tx((db) => saveEntry(db, body));
      const closed = await a.tx((db) =>
        saveTask(db, { version: task.version, status }, task.id),
      );
      expect(closed.completed_at).toBe(status === "done" ? now : null);
      expect(
        await a.tx((db) => calendarApi(db, "calendar", "GET", day)),
      ).toEqual({ entries: [] });
      await expect(a.tx((db) => saveEntry(db, body))).rejects.toMatchObject({
        code: "task_closed",
      });
      const reopened = await a.tx((db) =>
        saveTask(db, { version: closed.version, status: "open" }, task.id),
      );
      expect(reopened.completed_at).toBeNull();
      const block = await a.tx((db) => saveEntry(db, body));
      await a.tx((db) =>
        saveEntry(db, { version: block.version, cancel: true }, block.id),
      );
      expect(
        await a.tx((db) =>
          db.q("select status from tasks where id=$1", [task.id]),
        ),
      ).toEqual([{ status: "open" }]);
    },
  );

  it("preserves past work history after completion", async () => {
    const a = context(await newUser(), now);
    const task = await a.tx((db) => saveTask(db, work));
    const block = await a.tx((db) =>
      saveEntry(db, { ...appointment, task_id: task.id }),
    );
    const later = context(a.userId, at("10:30"));
    await later.tx((db) =>
      saveTask(db, { version: task.version, status: "done" }, task.id),
    );
    expect(
      await later.tx((db) => calendarApi(db, "calendar", "GET", day)),
    ).toEqual({ entries: [block] });
  });
});
