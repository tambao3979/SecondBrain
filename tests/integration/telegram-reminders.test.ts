import { expect, it, vi } from "vitest";
import { context } from "@/server/db";
import { TelegramError, type BotApi } from "@/server/telegram/api";
import { sendReminders } from "@/server/telegram/reminders";
import { newUser } from "./user";

const NOW = "2027-03-15T01:10:00.000Z"; // 08:10 in Vietnam
const at = (hm: string) => `2027-03-15T${hm}:00+07:00`;
const owner = { botId: 123, chatId: 456 };

async function event(
  user: string,
  title: string,
  start: string,
  end = "09:00",
) {
  const id = crypto.randomUUID();
  await context(user).tx((db) =>
    db.q(
      `insert into calendar_entries(id,kind,title,starts_at,ends_at)
       values($1,'event',$2,$3,$4)`,
      [id, title, at(start), at(end)],
    ),
  );
  return id;
}

async function block(
  user: string,
  title: string,
  start: string,
  status = "open",
) {
  await context(user).tx(async (db) => {
    const [task] = await db.q(
      "insert into tasks(title,duration_min) values($1,15) returning id",
      [title],
    );
    await db.q(
      `insert into calendar_entries(kind,title,starts_at,ends_at,task_id)
       values('block',$1,$2::timestamptz,$2::timestamptz + interval '15 minutes',$3)`,
      [title, at(start), task.id],
    );
    if (status !== "open")
      await db.q("update tasks set status=$1 where id=$2", [status, task.id]);
  });
}

async function reminderContext(user: string, now = NOW) {
  await context(user).tx((db) =>
    db.q("update profiles set reminder_min=10 where user_id=$1", [user]),
  );
  return context(user, now);
}

it("sends only due active entries, isolates users, and deduplicates repeats", async () => {
  const user = await newUser();
  const other = await newUser();
  const ctx = context(user, NOW);
  await ctx.tx((db) => db.q("update profiles set reminder_min=60"));
  await event(user, "Đúng giờ", "08:15", "08:25");
  await event(user, "Ngoài cửa sổ", "09:11", "09:30");
  await event(user, "Đã bắt đầu", "08:10", "08:15");
  const dismissed = await event(user, "Đã bỏ qua", "08:25", "08:30");
  const cancelled = await event(user, "Đã hủy", "09:00", "09:10");
  await block(user, "Khối mở", "08:30");
  await block(user, "Khối xong", "08:45", "done");
  await ctx.tx(async (db) => {
    await db.q("update calendar_entries set dismissed_at=now() where id=$1", [
      dismissed,
    ]);
    await db.q("update calendar_entries set cancelled_at=now() where id=$1", [
      cancelled,
    ]);
  });
  await event(other, "Của người khác", "08:15");

  const send = vi.fn<BotApi["send"]>(async () => undefined);
  expect(
    (
      await Promise.all([
        sendReminders(ctx, owner, send),
        sendReminders(ctx, owner, send),
      ])
    ).sort(),
  ).toEqual([0, 2]);
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0][1].text).toContain("Đúng giờ");
  expect(send.mock.calls[0][1].text).toContain("Khối mở");
  expect(send.mock.calls[0][1].text).toContain("15/03/2027 08:15");
  expect(send.mock.calls[0][1].text).not.toMatch(
    /Đã|Khối xong|người khác|Ngoài/,
  );
  expect(send.mock.calls[0][0]).toBe(owner.chatId);
  expect(await sendReminders(ctx, owner, send)).toBe(0);
  expect(send).toHaveBeenCalledTimes(1);
  expect(
    await context(other, NOW).tx((db) =>
      db.q("select count(*)::int as count from operations"),
    ),
  ).toEqual([{ count: 0 }]);
});

it("fills the second bundle past the ten previously delivered entries, respecting the end of the window", async () => {
  const ctx = context(await newUser(), NOW);
  await ctx.tx(async (db) => {
    await db.q("update profiles set reminder_min=60");
    await db.q(
      `insert into calendar_entries(kind,title,starts_at,ends_at)
      select 'event','Mục '||i, $1::timestamptz + i*interval '5 minutes', $1::timestamptz + (i+1)*interval '5 minutes'
      from generate_series(1,13) i`,
      [db.now],
    );
  });
  const send = vi.fn<BotApi["send"]>(async () => {});
  expect(await sendReminders(ctx, owner, send)).toBe(10);
  expect(await sendReminders(ctx, owner, send)).toBe(2);
  expect(send.mock.calls[1][1].text).toContain("Mục 12");
  expect(send.mock.calls[1][1].text).not.toContain("Mục 13");
  expect(await sendReminders(ctx, owner, send)).toBe(0);
});
it("uses starts_at in the key so a moved entry gets a fresh reminder", async () => {
  const user = await newUser();
  const ctx = await reminderContext(user);
  const id = await event(user, "Dời lịch", "08:15");
  const send = vi.fn<BotApi["send"]>(async () => undefined);
  expect(await sendReminders(ctx, owner, send)).toBe(1);
  await ctx.tx((db) =>
    db.q("update calendar_entries set starts_at=$1,ends_at=$2 where id=$3", [
      at("08:20"),
      at("09:05"),
      id,
    ]),
  );
  expect(await sendReminders(context(user, at("08:15")), owner, send)).toBe(1);
  expect(send).toHaveBeenCalledTimes(2);
});

it("bubbles Telegram 429 and retries the clear failure after cooldown", async () => {
  const user = await newUser();
  const ctx = await reminderContext(user);
  await event(user, "Thử lại", "08:15");
  const error = new TelegramError(429, 17);
  const send = vi
    .fn<BotApi["send"]>()
    .mockRejectedValueOnce(error)
    .mockResolvedValue(undefined);
  await expect(sendReminders(ctx, owner, send)).rejects.toBe(error);
  expect(send).toHaveBeenCalledTimes(1);
  expect(await sendReminders(ctx, owner, send)).toBe(1);
  expect(send).toHaveBeenCalledTimes(2);
});

it("does not retry an ambiguous network response, avoiding duplicate notices", async () => {
  const user = await newUser();
  const ctx = await reminderContext(user);
  await event(user, "Không rõ", "08:15");
  const send = vi.fn<BotApi["send"]>().mockRejectedValue(new Error("timeout"));
  await expect(sendReminders(ctx, owner, send)).rejects.toThrow("timeout");
  expect(await sendReminders(ctx, owner, send)).toBe(0);
  expect(send).toHaveBeenCalledTimes(1);
});

it("does not call Telegram when reminders are disabled", async () => {
  const user = await newUser();
  const ctx = context(user, NOW);
  await event(user, "Tắt nhắc", "08:15");
  await ctx.tx((db) => db.q("update profiles set reminder_min=0"));
  const send = vi.fn<BotApi["send"]>(async () => undefined);
  expect(await sendReminders(ctx, owner, send)).toBe(0);
  expect(send).not.toHaveBeenCalled();
});
