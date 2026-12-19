import { expect, it } from "vitest";
import { context } from "@/server/db";
import { saveNote } from "@/server/notes";
import {
  catalog,
  duplicates,
  listTags,
  sources,
  tagSuggestions,
} from "@/server/telegram/knowledge";
import { newUser } from "./user";

it("ignores Vietnamese question filler, ranks full words and finds the original excerpt far into a note", async () => {
  const ctx = context(await newUser());
  await ctx.tx(async (db) => {
    await saveNote(db, {
      title: "Ghi chú dự án Sao Mai",
      body_md: "Tôi đã nghiên cứu về thiết kế.",
      pinned: true,
    });
    expect(await sources(db, "Tôi đã nghiên cứu gì về AI?")).toEqual([]);
    expect(await sources(db, "Tôi đã lưu những ghi chú nào?")).toEqual([]);
    expect(await sources(db, "  % .* ")).toEqual([]);
    expect(
      await sources(db, "Có ghi chú nào liên quan đến Pulsar không?"),
    ).toEqual([]);

    const body = await saveNote(db, {
      title: "Khảo sát",
      body_md:
        "Mở đầu. ".repeat(400) + "Đường sắt AI" + "\n\nPhụ lục".repeat(200),
    });
    const tag = await saveNote(db, { title: "Đề tài", tags: ["AI"] });
    const title = await saveNote(db, { title: "AI Agent" });
    const hits = await sources(db, "Tôi đã nghiên cứu gì về AI?");
    expect(hits.map((n) => n.id)).toEqual([title.id, tag.id, body.id]);
    expect(hits[1].snippet).toContain("AI");
    expect(hits[2].snippet).toContain("Đường sắt AI");
    expect(hits[2].snippet.length).toBeLessThanOrEqual(700);
    expect(await sources(db, "duong sat là gì?")).toMatchObject([
      { id: body.id },
    ]);
  });
});

it("ranks matching projects and pins, caps results, and does not include body-only matches in the catalog", async () => {
  const ctx = context(await newUser());
  await ctx.tx(async (db) => {
    const project = await saveNote(db, {
      title: "Dự án Sao Mai",
      tags: ["Thiết kế"],
      body_md: "Thông tin riêng tư",
    });
    const pin = await saveNote(db, { title: "Sổ tay", pinned: true });
    const byTag = await saveNote(db, { title: "Bảng giá", tags: ["Sao-Mai"] });
    await saveNote(db, { title: "Khác", body_md: "Sao Mai" });
    for (let i = 0; i < 9; i++) {
      await saveNote(db, {
        title: "Tệp " + i,
        tags: [
          "Thiết kế",
          ...Array.from({ length: 8 }, (_, j) => "Mẫu " + (i * 8 + j)),
        ],
        body_md: "Sao Mai",
      });
    }
    const input = await catalog(db, "Xem lại dự án Sao Mai!");
    expect(input.related).toEqual([
      { id: project.id, title: project.title },
      { id: byTag.id, title: byTag.title },
      { id: pin.id, title: pin.title },
    ]);
    expect(input.tags).toHaveLength(60);
    expect(input.tags[0]).toBe("Thiết kế");
    expect((await catalog(db, "Thiết kế")).related).toHaveLength(8);
    const hits = await sources(db, "Sao Mai");
    expect(hits).toHaveLength(5);
    expect(hits[0].id).toBe(project.id);
    expect(hits[1].id).toBe(byTag.id);
  });
});

it("keeps all five commands scoped to the owner and ignores trash even when URLs and tags match", async () => {
  const owner = context(await newUser());
  const other = context(await newUser());
  const shared = {
    title: "Sổ tay Polaris",
    source_url: "https://example.test/post",
    pinned: true,
  };
  await other.tx((db) =>
    saveNote(db, { ...shared, tags: ["polaris", "Nội bộ"] }),
  );
  await owner.tx(async (db) => {
    const removed = await saveNote(db, {
      ...shared,
      tags: ["Po-laris", "Thùng rác"],
    });
    await saveNote(
      db,
      { version: removed.version, deleted_at: true },
      removed.id,
    );
    const kept = await saveNote(db, { ...shared, tags: ["Polaris"] });
    expect(await sources(db, "polaris")).toMatchObject([{ id: kept.id }]);
    expect(await catalog(db, "Polaris")).toEqual({
      tags: ["Polaris"],
      related: [{ id: kept.id, title: kept.title }],
    });
    expect(await duplicates(db)).toEqual([]);
    expect(await listTags(db)).toEqual(["#Polaris (1)"]);
    expect(await tagSuggestions(db)).toEqual([]);
  });
});

it("flags canonical URLs, close titles and recaptured articles without exposing URLs or body details", async () => {
  const ctx = context(await newUser());
  await ctx.tx(async (db) => {
    const url = "https://example.test/page?id=secret";
    const first = await saveNote(db, {
      title: "Bài đọc",
      source_url: url + "&utm_source=feed",
    });
    const second = await saveNote(db, {
      title: "Thư viện",
      source_url: url + "#section",
    });
    await saveNote(db, {
      title: "Nguồn khác",
      source_url: "https://example.test/page?id=two",
    });
    await saveNote(db, { title: "Kế hoạch Sao Mai" });
    await saveNote(db, { title: "Ke hoach Sao Mai mới" });
    await saveNote(db, { title: "Kế hoạch ngân sách" });
    const article =
      "Nội dung gốc: Khu bảo tồn thiên nhiên đón đàn chim di cư về trú đông bên bờ hồ. ";
    await saveNote(db, {
      title: "Sinh thái",
      body_md: "https://a.test/abc\n" + article,
    });
    await saveNote(db, {
      title: "Mùa lạnh",
      body_md: "https://b.test/def\n" + article + "Năm nay.",
    });
    await saveNote(db, {
      title: "Việc nhà",
      body_md: "Nội dung gốc: Trồng cây.",
    });
    await saveNote(db, { title: "Ngắn", body_md: "Nội dung gốc: Trồng cây." });
    const lines = await duplicates(db);
    expect(lines).toHaveLength(3);
    const urls = lines.find((line) => line.includes("URL"));
    expect(urls).toContain(first.id.slice(0, 8));
    expect(urls).toContain(second.id.slice(0, 8));
    expect(lines.find((line) => line.includes("Kế hoạch Sao Mai"))).toContain(
      "Ke hoach Sao Mai mới",
    );
    expect(lines.find((line) => line.includes("Sinh thái"))).toContain(
      "Mùa lạnh",
    );
    expect(lines.join("\n")).not.toMatch(
      /secret|https|chim di cư|Nguồn khác|Việc nhà/,
    );
  });
});

it("limits duplicate groups and keeps each suggestion on one line", async () => {
  const ctx = context(await newUser());
  await ctx.tx(async (db) => {
    for (let i = 0; i < 17; i++) {
      await saveNote(db, {
        title: "Đọc\n" + "bài ".repeat(48) + i,
        source_url: "https://example.test",
      });
    }
    const lines = await duplicates(db);
    expect(lines).toHaveLength(12);
    expect(lines.join("\n").length).toBeLessThan(3000);
    expect(lines.every((line) => !line.includes("\n"))).toBe(true);
  });
});

it("suggests less frequent spellings toward an existing tag without combining counts or editing notes", async () => {
  const ctx = context(await newUser());
  await ctx.tx(async (db) => {
    await saveNote(db, {
      title: "A",
      tags: ["Sao Mai", "sao mai", "Marketing", "AI", "Phase-1"],
    });
    await saveNote(db, {
      title: "B",
      tags: ["Sao Mai", "Marketing", "UI", "Phase-2"],
    });
    const rare = await saveNote(db, {
      title: "C",
      tags: ["sao-mai", "Markting", "Sao Bắc"],
    });
    const lines = await tagSuggestions(db);
    expect(lines.sort()).toEqual([
      "#Markting (1) → #Marketing (2)",
      "#sao-mai (1) → #Sao Mai (2)",
    ]);
    const tags = await listTags(db);
    expect(tags.slice(0, 2)).toEqual(["#Marketing (2)", "#Sao Mai (2)"]);
    expect(tags).toContain("#sao-mai (1)");
    expect(
      await db.q("select tags,version from notes where id=$1", [rare.id]),
    ).toEqual([{ tags: rare.tags, version: rare.version }]);
  });
});
