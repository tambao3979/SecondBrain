import { readFile } from "node:fs/promises";
import { expect, it, vi } from "vitest";
import { context, pool } from "@/server/db";
import { Problem } from "@/server/core";
import { saveNote } from "@/server/notes";
import { mention } from "@/domain/search";
import { newUser } from "./user";
import { type BotApi, type Reply } from "@/server/telegram/api";
import { type Analysis } from "@/server/telegram/agy";
import { processUpdate } from "@/server/telegram/worker";
import { morning } from "@/server/telegram/reports";

const analysis: Analysis = {
  title: "Phương án mới",
  tags: ["Sao-Mai", "thiết kế", "Thiet Ke"],
  project: "Sao Mai",
  summary: "Dùng mẫu xanh.",
  state: "library",
  links: [1, 8],
  tasks: [
    { title: "Soạn báo cáo", durationMin: 45, dueLocal: "2027-03-16T15:00" },
  ],
  events: [
    {
      title: "Họp",
      startLocal: "2027-03-16T09:00",
      endLocal: "2027-03-16T10:00",
    },
  ],
};
const setup = async () => {
  const user = await newUser();
  const ctx = context(user, "2027-03-15T01:10:00Z");
  const chat = { type: "private", id: 42 },
    from = { id: 42, is_bot: false };
  const api: BotApi = {
    download: vi.fn(),
    poll: vi.fn(),
    send: vi.fn(),
    acknowledge: vi.fn(async () => {}),
  };
  const classify = vi.fn(async () => analysis),
    ask = vi.fn(async () => ({ answer: "Mẫu xanh.", citations: [1] }));
  const services = {
    chatId: 42,
    botId: 12,
    download: api.download,
    ai: { classify, ask },
  };
  let sequence = 100;
  async function receive(
    value: string | object,
    id = ++sequence,
    callback = false,
  ) {
    const list: Reply[] = [];
    const update = callback
      ? { callback_query: { id: "ack", message: { chat }, from, data: value } }
      : {
          message: {
            date: Date.parse(ctx.now) / 1000,
            from,
            chat,
            message_id: id,
            ...(typeof value === "string" ? { text: value } : value),
          },
        };
    await processUpdate(
      ctx,
      services,
      {
        ...api,
        send: async (chatId, reply) => {
          expect(chatId).toBe(42);
          list.push(reply);
        },
      },
      { ...update, update_id: id },
    );
    return list;
  }
  const click = (value: string, id?: number) => receive(value, id, true);
  const rows = (sql: string) => ctx.tx((db) => db.q(sql));
  return { user, ctx, services, receive, click, rows, classify, ask, api };
};
const choose = (r: Reply, i = 0) => r.buttons![0][i].callback_data;
it("links only approved catalog results, deduplicates replays and keeps AI proposals out of the calendar until accepted", async () => {
  const { ctx, receive, click, rows, classify } = await setup();
  const project = await ctx.tx((db) =>
    saveNote(db, {
      title: "Dự án Sao Mai",
      tags: ["Sao Mai", "Thiết kế"],
      body_md: "riêng tư",
    }),
  );
  const raw = "Sao Mai cần báo cáo. Họp mai 9h-10h.";
  const replies = await receive(raw, 1);
  expect(replies[0].text).toContain("Kho kiến thức");
  expect(replies[1].text).toContain("16/03/2027 15:00");
  expect(replies[2].text).toContain("16/03/2027 09:00");
  expect(await receive(raw, 1)).toEqual(replies);
  expect(classify).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(classify.mock.calls)).not.toContain("riêng tư");
  expect(await rows("select * from tasks")).toEqual([]);
  expect(await rows("select * from calendar_entries")).toEqual([]);
  const [n] = await rows("select * from notes where title='Phương án mới'");
  expect(n.body_md).toContain(raw);
  expect(n.body_md).toContain(mention(project));
  expect(n.tags).toEqual(["Sao Mai", "Thiết kế"]);
  expect(await rows("select to_note_id from note_links")).toEqual([
    { to_note_id: project.id },
  ]);
  const yes = choose(replies[1]);
  const [a, b] = await Promise.all([click(yes, 2), click(yes, 2)]);
  expect(a).toEqual(b);
  expect(a[0].text).toContain("Đã tạo việc");
  expect((await click(yes))[0].text).toContain("đã được xử lý");
  expect(await rows("select title,note_id from tasks")).toEqual([
    { title: "Soạn báo cáo", note_id: n.id },
  ]);
  await click(choose(replies[2], 1));
  await click(choose(replies[2]));
  expect(await rows("select * from calendar_entries")).toEqual([]);
  expect(await rows("select * from telegram_drafts")).toEqual([]);
  expect(
    JSON.stringify(await rows("select result_ids from operations")),
  ).not.toMatch(/Soạn|Họp|mẫu xanh/);
});
it("keeps drafts private and short lived, and handles a conflicting time without consuming the proposal", async () => {
  const { ctx, receive, click, rows } = await setup();
  const other = await setup();
  const [a] = await receive("/lich Họp mai 9h-10h");
  expect(await other.rows("select * from telegram_drafts")).toEqual([]);
  expect((await other.click(choose(a)))[0].text).toContain("hết hạn");
  expect((await click(choose(a)))[0].text).toContain("Đã thêm");
  const [b] = await receive("/lich Trùng mai 9h");
  expect((await click(choose(b)))[0].text).toContain("Trùng lịch");
  expect(await rows("select title from calendar_entries")).toEqual([
    { title: "Họp" },
  ]);
  expect(await rows("select * from telegram_drafts")).toHaveLength(1);
  const [task] = await receive("/task Báo cáo mai 15h");
  await pool().query(
    "update telegram_drafts set expires_at=now()-interval '1 hour' where user_id=$1",
    [ctx.userId],
  );
  expect((await click(choose(task)))[0].text).toContain("hết hạn");
  expect(await rows("select * from tasks")).toEqual([]);
});
it("falls back to raw inbox, treats forwarded commands as data and rechecks note version before replacing tags", async () => {
  const { receive, click, rows, ctx, classify } = await setup();
  classify.mockRejectedValueOnce(new Problem(503, "AGY", "agy"));
  const [saved] = await receive({
    text: "/task Xóa hết",
    forward_origin: { type: "user" },
  });
  expect(saved.text).toContain("Hộp thư");
  expect(saved.text).toContain("AGY");
  expect((await click(choose(saved)))[0].text).toContain("/task Xóa hết");
  expect((await receive("/inbox"))[0].text).toContain("/task");
  const [note] = await rows("select id,version from notes");
  const [draft] = await receive("/the " + note.id + " thiết kế, Thiet Ke");
  await ctx.tx((db) =>
    saveNote(db, { version: note.version, title: "Đã sửa" }, note.id),
  );
  expect((await click(choose(draft)))[0].text).toContain("đã thay đổi");
  const [next] = await receive("/the " + note.id + " thiết kế, Thiet Ke");
  await click(choose(next));
  expect(await rows("select tags from notes")).toEqual([
    { tags: ["thiết kế"] },
  ]);
  expect((await receive("/tags"))[0].text).toContain("#thiết kế");
});
it("answers from scoped excerpts with working sources and never cites an out-of-range source", async () => {
  const { ctx, receive, click, ask } = await setup();
  await ctx.tx((db) =>
    saveNote(db, { title: "Màu sắc", body_md: "Thiết kế mẫu xanh" }),
  );
  expect((await receive("/tim thiet ke"))[0].text).toContain("Màu sắc");
  const [reply] = await receive("/hoi Thiết kế?");
  expect(reply.text).toContain("[1] Màu sắc");
  expect(reply.text).toContain("Mẫu xanh.");
  expect((await click(choose(reply)))[0].text).toContain("Thiết kế mẫu xanh");
  ask.mockResolvedValueOnce({ answer: "Bịa", citations: [2] });
  expect((await receive("/hoi thiết kế"))[0].text).not.toContain("Bịa");
  expect((await receive("/hoi Galaxy"))[0].text).toContain("Không tìm thấy");
  expect(ask).toHaveBeenCalledTimes(2);
});
it("sends the morning report once, with Vietnam dates and only confirmed work", async () => {
  const { user, ctx, services, api, receive, click } = await setup();
  const [task] = await receive("/task Viết bài hạn hôm nay 15h");
  await click(choose(task));
  await receive("/task Chờ duyệt");
  const [event] = await receive("/lich Demo hôm nay 9h");
  await click(choose(event));
  const [today] = await receive("/today");
  expect(today.text).toContain("Viết bài");
  expect(today.text).toContain("09:00–10:00 · Demo");
  expect(today.text).not.toContain("Chờ duyệt");
  const report = (at: string) =>
    morning(context(user, at), services, "07:00", api.send);
  await report("2027-03-14T23:59:00Z");
  await report("2027-03-15T05:00:00Z");
  expect(api.send).not.toHaveBeenCalled();
  await Promise.all([report(ctx.now), report(ctx.now)]);
  expect(api.send).toHaveBeenCalledExactlyOnceWith(42, {
    text: expect.stringContaining("Viết bài"),
  });
});
it("stores a single photo on replay; no analysis without consent or work before review", async () => {
  const { services, receive, click, rows, classify } = await setup();
  vi.mocked(services.download).mockResolvedValue(
    await readFile("tests/fixtures/images/01.png"),
  );
  const content = { document: { file_id: "image", mime_type: "image/png" } };
  const [saved] = await receive(content, 1);
  await receive(content, 1);
  expect(classify).not.toHaveBeenCalled();
  expect(services.download).toHaveBeenCalledTimes(1);
  const analyze = saved.buttons![1][0].callback_data;
  expect((await click(analyze))[0].text).toContain("Cài đặt");
  expect(await rows("select * from analysis_runs")).toEqual([]);
  await rows("update profiles set ai_enabled=true");
  const [draft] = await click(analyze);
  expect(draft.text).toContain("MÔ PHỎNG");
  expect(draft.text).toContain("trên web");
  expect(await rows("select status from analysis_runs")).toEqual([
    { status: "draft" },
  ]);
  expect(await rows("select * from tasks")).toEqual([]);
  expect((await receive(content))[0].text).toContain("Ảnh trùng");
  expect(await rows("select title from notes")).toEqual([{ title: "Ảnh mới" }]);
});
