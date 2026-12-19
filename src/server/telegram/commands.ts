import { z } from "zod";
import { type Context, type DB, Problem } from "@/server/core";
import { notesApi } from "@/server/notes";
import { cleanTags, wikiLink } from "@/domain/search";
import type { Note, Run } from "@/domain/model";
import { visionResult } from "@/domain/vision";
import { imagesApi, confirmApi } from "@/server/images";
import { type Reply, button, clip, type Incoming } from "./api";
import {
  type Services,
  type CaptureReceipt,
  collect,
  prepareCapture,
} from "./capture";
import {
  activeNote,
  propose,
  preview,
  quick,
  decide,
  pendingProposals,
  proposalPageSize,
  type Owner,
} from "./drafts";
import { listTags, sources, duplicates, tagSuggestions } from "./knowledge";
import { agenda, requestKey } from "./reports";

const help = [
  "Second Brain · Gửi nội dung hoặc /luu nội dung để lưu. Ảnh và PDF gửi dưới dạng tệp; tin thoại cần bật chuyển giọng nói.",
  "/doc https://… · đọc trang công khai",
  "/tim từ khóa · tìm ghi chú",
  "/hoi câu hỏi · hỏi AGY với trích đoạn từ kho",
  "/inbox · Hộp thư    /tags · thẻ thường dùng",
  "/choduyet · xem lại đề xuất việc, lịch và thẻ",
  "/trung · ghi chú có thể trùng",
  "/goptag · gợi ý hợp nhất thẻ",
  "/task Viết báo cáo 45p hạn mai 15h",
  "/lich Họp mai 9h-10h",
  "/today · lịch và việc theo giờ Việt Nam",
  "Việc, lịch và sửa thẻ chỉ được áp dụng khi bạn xác nhận. Không gửi mật khẩu hoặc khóa.",
].join("\n");
const uuid = z.uuid();
const stale = () =>
  new Problem(409, "Mục không còn khả dụng. Hãy kiểm tra trong ứng dụng.");
const label = {
  task: "Đã tạo việc.",
  event: "Đã thêm vào lịch.",
  cancelled: "Đã bỏ qua đề xuất.",
  tags: "Đã cập nhật thẻ.",
  reviewed: "Đã lưu thông tin ảnh.",
};
type Receipt =
  | CaptureReceipt
  | { kind: "preview"; id: string }
  | { kind: keyof typeof label };
const openNote = (id: string, text = "Xem ghi chú") =>
  button(clip(text, 55), "view:" + id);
const tagLine = (n: Note) =>
  n.tags.length
    ? clip(n.tags.map((t) => "#" + t).join(" · "), 400)
    : "Chưa gắn thẻ";

async function view(db: DB, id: string, page = 0): Promise<Reply> {
  const n = await activeNote(db, id);
  const body = n.body_md.replace(wikiLink, "[[$1]]");
  let start = page * 2600,
    end = start + 2600;
  // A split surrogate pair would make Telegram reject both pages.
  if (/[\uDC00-\uDFFF]/.test(body[start])) start--;
  if (/[\uDC00-\uDFFF]/.test(body[end])) end--;
  if (start && start >= body.length) throw stale();
  const next = body.length > end;
  const buttons = [button("Sửa thẻ", "edit:" + id)];
  if (page)
    buttons.unshift(button("Trang trước", "view:" + id + ":" + (page - 1)));
  if (next) buttons.push(button("Trang sau", "view:" + id + ":" + (page + 1)));
  return {
    text: [n.title, tagLine(n), body.slice(start, end), clip(n.source_url, 500)]
      .filter(Boolean)
      .join("\n\n"),
    buttons: [buttons],
  };
}
async function search(db: DB, q: string, inbox: boolean): Promise<Reply> {
  if (!inbox && !q) throw new Problem(400, "Mẫu: /tim Sao Mai");
  const result = (await notesApi(
    db,
    "search",
    "GET",
    inbox ? { state: "inbox" } : { q },
  )) as {
    items: { id: string; title: string; snippet: string }[];
    total: number;
  };
  if (!result.total)
    return { text: inbox ? "Hộp thư trống." : "Không tìm thấy ghi chú." };
  const items = result.items.slice(0, 8);
  return {
    text: [
      (inbox ? "Hộp thư" : "Tìm kiếm") +
        " · " +
        items.length +
        "/" +
        result.total,
      ...items.map(
        (n, i) =>
          i +
          1 +
          ". " +
          clip(n.title, 120) +
          "\n" +
          clip(n.snippet.replace(wikiLink, "[[$1]]"), 160),
      ),
    ].join("\n\n"),
    buttons: items.map((n, i) => [openNote(n.id, i + 1 + ". " + n.title)]),
  };
}
async function queue(db: DB, owner: Owner, page: number): Promise<Reply> {
  const rows = await pendingProposals(db, owner, page * proposalPageSize);
  if (!rows.length)
    return {
      text: page
        ? "Danh sách đã thay đổi. Nhắn /choduyet để xem lại."
        : "Không có đề xuất chờ duyệt.",
    };
  const more = rows.length > proposalPageSize;
  if (more) rows.pop();
  const buttons = rows.map((p) => {
    const kind =
      p.kind === "task" ? "Việc" : p.kind === "event" ? "Lịch" : "Thẻ";
    const title = p.kind === "tags" ? (p.noteTitle ?? p.title) : p.title;
    return [
      button(
        clip((p.outdated ? "Nguồn đã đổi · " : "") + kind + " · " + title, 58),
        "review:" + p.id,
      ),
    ];
  });
  const nav = [];
  if (page) nav.push(button("Trang trước", "queue:" + (page - 1)));
  if (more) nav.push(button("Trang sau", "queue:" + (page + 1)));
  if (nav.length) buttons.push(nav);
  return {
    text:
      "Chờ duyệt · trang " +
      (page + 1) +
      "\nSắp hết hạn trước. Chọn một đề xuất để kiểm tra trước khi xác nhận.",
    buttons,
  };
}
async function ask(
  ctx: Context,
  services: Services,
  question: string,
): Promise<Reply> {
  if (!question)
    throw new Problem(400, "Mẫu: /hoi Dự án Sao Mai đã chọn màu gì?");
  const refs = await ctx.tx((db) => sources(db, question));
  if (!refs.length) return { text: "Không tìm thấy nguồn phù hợp trong kho." };
  let answer = "Chưa có câu trả lời từ AGY. Đây là các đoạn liên quan:",
    indices = refs.map((_, i) => i);
  if (services.ai) {
    try {
      const result = await services.ai.ask({
        question,
        sources: refs.map(({ title, snippet }) => ({ title, snippet })),
      });
      if (result.citations.every((n) => n >= 1 && n <= refs.length)) {
        answer = result.answer;
        indices = [...new Set(result.citations.map((n) => n - 1))];
      }
    } catch (e) {
      if (!(e instanceof Problem && e.code === "agy")) throw e;
    }
  }
  const excerpts = indices.map(
    (i) =>
      "[" +
      (i + 1) +
      "] " +
      clip(refs[i].title, 100) +
      "\n" +
      clip(refs[i].snippet, 240),
  );
  return {
    text: answer + "\n\nNguồn:\n" + excerpts.join("\n\n"),
    buttons: indices.map((i) => [
      openNote(refs[i].id, "[" + (i + 1) + "] " + refs[i].title),
    ]),
  };
}

async function imageDraft(db: DB, id: string) {
  const [row] = await db.q<
    Pick<Run, "result_json" | "model"> & { note_id: string; version: number }
  >(
    "select r.result_json,r.model,n.id note_id,n.version from analysis_runs r join attachments a on a.id=r.attachment_id and a.user_id=r.user_id join notes n on n.user_id=a.user_id and n.id=a.note_id where r.user_id=$1 and r.id=$2 and r.status='draft' and n.deleted_at is null",
    [db.userId, id],
  );
  if (!row) throw stale();
  const d = visionResult.parse(row.result_json);
  const text = [
    row.model === "mock" ? "MÔ PHỎNG · không phải OCR" : "Nháp phân tích ảnh",
    d.title,
    d.description,
    d.text,
    d.summary,
    d.tags.join(" · "),
    ...d.uncertainties,
  ]
    .filter(Boolean)
    .join("\n\n");
  const needsWeb = !!(
    d.tasks.length ||
    d.events.length ||
    d.decisions.length ||
    text.length > 3200
  );
  return { d, text, needsWeb, row };
}
async function analyze(
  ctx: Context,
  services: Services,
  id: string,
  mode: "mock" | "live",
): Promise<Reply> {
  const result = (await imagesApi(ctx, "analysis", "POST", {
    attachmentId: id,
    mode,
    requestId: requestKey(services, "analysis:" + mode + ":" + id).id,
  })) as { id: string; status: string };
  if (result.status !== "draft")
    return {
      text: "Lượt đọc ảnh đã được xử lý. Mở ảnh trên web để xem hoặc thử lại.",
    };
  const { text, needsWeb, row } = await ctx.tx((db) =>
    imageDraft(db, result.id),
  );
  return needsWeb
    ? {
        text:
          clip(text, 3200) +
          "\n\nMở ảnh trong Hộp thư trên web để duyệt toàn bộ nội dung, việc và lịch. Chưa áp dụng.",
      }
    : {
        text: text + "\n\nChưa áp dụng. Kiểm tra trước khi lưu.",
        buttons: [
          [
            button(
              "Lưu nội dung và thẻ",
              "apply:" + result.id + ":" + row.version,
            ),
          ],
        ],
      };
}
async function applyImage(
  db: DB,
  id: string,
  version: number,
): Promise<Receipt> {
  const { d, needsWeb } = await imageDraft(db, id);
  if (needsWeb) throw stale();
  await confirmApi(db, "analysis/" + id + "/confirm", "POST", {
    noteVersion: version,
    zoneChecked: false,
    edited: d,
    selected: {
      title: true,
      text: !!d.text.trim(),
      description: !!d.description.trim(),
      summary: !!d.summary.trim(),
      tags: d.tags.map(() => true),
      decisions: [],
      tasks: [],
      events: [],
    },
  });
  return { kind: "reviewed" };
}

async function render(
  db: DB,
  services: Services,
  receipt: Receipt,
): Promise<Reply[]> {
  if (receipt.kind === "preview")
    return [
      (await preview(db, services, receipt.id)) ?? {
        text: "Đề xuất đã xử lý hoặc hết hạn.",
      },
    ];
  if (receipt.kind !== "note") return [{ text: label[receipt.kind] }];
  const note = await activeNote(db, receipt.id);
  const first = receipt.duplicate
    ? "Ảnh trùng, không ghi đè bản cũ."
    : note.state === "library"
      ? "Đã lưu vào Kho kiến thức."
      : "Đã lưu vào Hộp thư.";
  const lines = [first, note.title, tagLine(note)];
  if (receipt.unclassified)
    lines.push("AGY chưa phân loại được. Đã giữ nội dung gốc.");
  const buttons = [[openNote(note.id), button("Sửa thẻ", "edit:" + note.id)]];
  const mode = process.env.VISION_MODE;
  if (receipt.photoId) {
    if (mode === "mock" || mode === "live")
      buttons.push([
        button(
          mode === "mock"
            ? "Thử phân tích mô phỏng"
            : "Gửi ảnh cho OpenAI phân tích",
          mode + ":" + receipt.photoId,
        ),
      ]);
    else
      lines.push("Phân tích ảnh đang tắt. Có thể bật và duyệt sau trên web.");
  }
  const replies: Reply[] = [{ text: lines.join("\n"), buttons }];
  for (const id of receipt.drafts) {
    const reply = await preview(db, services, id);
    if (reply) replies.push(reply);
  }
  return replies;
}

async function route(
  ctx: Context,
  incoming: Incoming,
  services: Services,
): Promise<Reply[]> {
  const key = requestKey(services, "update:" + incoming.updateId);
  const prior = async (db: DB) => {
    const [row] = await db.q<{ result_ids: Receipt }>(
      "select result_ids from operations where user_id=$1 and request_id=$2 and action='telegram:update'",
      [db.userId, key.id],
    );
    return row?.result_ids;
  };
  // Serialize on the workspace lock. Receipts contain identifiers, never note/AI text.
  const commit = async (write: (db: DB) => Promise<Receipt>) =>
    ctx.tx(async (db) => {
      const previous = await prior(db);
      if (previous) return render(db, services, previous);
      const result = await write(db);
      await db.q(
        "insert into operations(request_id,action,input_hash,result_ids) values($1,'telegram:update',$2,$3)",
        [key.id, key.hash, result],
      );
      return render(db, services, result);
    });
  const read = async (work: (db: DB) => Promise<Reply>) => [await ctx.tx(work)];
  if ("callback" in incoming) {
    const [action, id, number, extra] = incoming.callback.data.split(":");
    if (/^queue:\d{1,6}$/.test(incoming.callback.data))
      return read((db) => queue(db, services, Number(id)));
    if (
      !uuid.safeParse(id).success ||
      extra !== undefined ||
      (number !== undefined && !/^\d{1,10}$/.test(number))
    )
      throw stale();
    if (action === "review")
      return read(
        async (db) =>
          (await preview(db, services, id)) ?? {
            text: "Đề xuất đã được xử lý hoặc hết hạn. Nhắn /choduyet để xem lại.",
          },
      );
    if (action === "yes" || action === "no")
      return commit(async (db) => ({
        kind: await decide(db, services, id, action === "yes"),
      }));
    if (action === "view")
      return read((db) => view(db, id, Number(number ?? 0)));
    if (action === "edit")
      return read(async (db) => {
        const note = await activeNote(db, id);
        return {
          text:
            "Gửi lệnh sau với danh sách thẻ mới (phân cách bằng dấu phẩy):\n/the " +
            note.id +
            " " +
            (note.tags.join(", ") || "Ý tưởng, Nghiên cứu"),
        };
      });
    if (action === "mock" || action === "live")
      return [await analyze(ctx, services, id, action)];
    if (action === "apply" && number)
      return commit((db) => applyImage(db, id, Number(number)));
    throw stale();
  }
  const msg = incoming.message;
  const raw = msg.text ?? "";
  // A forwarded message, URL or attachment caption never dispatches a command.
  const match =
    !msg.forward_origin && /^(\/\S+)(?:\s+([\s\S]*))?$/.exec(raw.trim());
  const command = match ? match[1].toLowerCase() : "";
  const body = match ? (match[2] ?? "").trim() : raw;
  const now = new Date(msg.date * 1000).toISOString();
  switch (command) {
    case "/help":
    case "/start":
    case "/id":
      return [
        {
          text:
            help +
            (services.ai
              ? "\nAGY bật: tin nhắn và ngữ cảnh liên quan được gửi để phân loại."
              : "\nAGY tắt: nội dung mới vào Hộp thư."),
        },
      ];
    case "/choduyet":
      return read((db) => queue(db, services, 0));
    case "/today":
      return read(async (db) => ({ text: await agenda(db) }));
    case "/tim":
    case "/inbox":
      return read((db) => search(db, body, command === "/inbox"));
    case "/tags":
    case "/goptag":
    case "/trung":
      return read(async (db) => {
        const tags = command === "/tags";
        const lines = await (
          tags ? listTags : command === "/trung" ? duplicates : tagSuggestions
        )(db);
        const heading = tags
          ? "Thẻ · số ghi chú"
          : command === "/trung"
            ? "Có thể trùng · 400 ghi chú mới nhất"
            : "Gợi ý gộp thẻ · chưa thay đổi gì";
        return {
          text: heading + "\n" + (lines.join("\n") || "Không có kết quả."),
        };
      });
    case "/hoi":
      return [await ask(ctx, services, body)];
    case "/task":
    case "/lich":
      return commit(async (db) => ({
        kind: "preview",
        id: await propose(db, services, quick(command, body, now)),
      }));
    case "/the":
      return commit(async (db) => {
        const [id, ...rest] = body.split(/\s+/);
        const tags = cleanTags(rest.join(" ").split(","));
        if (
          !uuid.safeParse(id).success ||
          !tags.length ||
          tags.length > 15 ||
          tags.some((t) => t.length > 40)
        )
          throw new Problem(
            400,
            "Nhấn Sửa thẻ ở ghi chú. Dùng 1–15 thẻ, mỗi thẻ tối đa 40 ký tự.",
          );
        return {
          kind: "preview",
          id: await propose(
            db,
            services,
            { kind: "tags", tags },
            await activeNote(db, id),
          ),
        };
      });
    case "":
    case "/doc":
    case "/luu": {
      const saved = await ctx.tx(prior);
      if (saved) return ctx.tx((db) => render(db, services, saved));
      const content = await collect(
        ctx,
        msg,
        services,
        requestKey(services, "photo:" + incoming.updateId).id,
        command,
        body,
      );
      return commit(await prepareCapture(ctx, services, content, now));
    }
    default:
      return [
        {
          text: "Lệnh không có trong /help. Để lưu nguyên văn, dùng /luu nội dung.",
        },
      ];
  }
}

export async function handle(
  ctx: Context,
  incoming: Incoming,
  services: Services,
): Promise<Reply[]> {
  try {
    return await route(ctx, incoming, services);
  } catch (e) {
    if (e instanceof Problem) return [{ text: e.message }];
    throw e;
  }
}
