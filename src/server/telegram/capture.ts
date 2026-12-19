import { type Context, type DB, Problem } from "@/server/core";
import { absolute, formats, maxBytes } from "@/domain/vision";
import {
  cleanTags,
  mention,
  normalize,
  sourceUrl,
  wikiLink,
} from "@/domain/search";
import { saveNote } from "@/server/notes";
import { imagesApi } from "@/server/images";
import { local } from "@/domain/today";
import type { Analysis, Analyst } from "./agy";
import type { Message, BotApi } from "./api";
import { activeNote, propose, type Owner } from "./drafts";
import { catalog } from "./knowledge";
import { readPdf, transcribeVoice } from "./files";
import { readWebsite } from "./website";

export type Services = Owner & { ai?: Analyst; download: BotApi["download"] };
type Content = {
  text: string;
  url?: string;
  source?: string;
  photo?: { id: string; noteId: string; duplicate: boolean };
};
export async function collect(
  ctx: Context,
  message: Message,
  services: Services,
  requestId: string,
  command: string,
  body: string,
): Promise<Content> {
  const { document, photo, voice } = message;
  const mediaLimit = 10 * 1024 * 1024;
  if (voice) {
    if (process.env.TELEGRAM_VOICE_ENABLED !== "true")
      throw new Problem(403, "Chuyển giọng nói đang tắt. Hãy gửi văn bản.");
    if (voice.duration > 600)
      throw new Problem(413, "Hãy gửi tin nhắn thoại tối đa 10 phút.");
    const transcript = await transcribeVoice(
      await services.download(voice, mediaLimit),
    );
    return {
      text: [message.caption, transcript].filter(Boolean).join("\n\n"),
      source: "Tin nhắn thoại · bản chép tự động",
    };
  }
  if (document?.mime_type === "application/pdf") {
    const pages = await readPdf(await services.download(document, mediaLimit));
    return {
      text: [message.caption, pages].filter(Boolean).join("\n\n"),
      source: "PDF · văn bản trích xuất",
    };
  }
  if (photo || document) {
    const mime = photo ? "image/jpeg" : document?.mime_type;
    if (!mime || !formats.includes(mime))
      throw new Problem(
        415,
        "Hãy gửi PDF có chữ, ảnh JPEG, PNG hoặc WebP tĩnh.",
      );
    const bytes = await services.download(photo?.at(-1) ?? document!, maxBytes);
    const file = new File([bytes as Buffer<ArrayBuffer>], "telegram", {
      type: mime,
    });
    const uploaded = (await imagesApi(ctx, "attachments", "POST", {
      requestId,
      file,
    })) as Required<Content>["photo"];
    return { text: message.caption ?? "", photo: uploaded };
  }
  if (command === "/doc") {
    if (!body || /\s/.test(body))
      throw new Problem(400, "Mẫu: /doc https://example.com/bai-viet");
    const page = await readWebsite(body);
    if (page.text.length > 50000)
      throw new Problem(
        413,
        "Bài viết dài hơn 50.000 ký tự. Hãy gửi trích đoạn cần lưu.",
      );
    const text = page.text.replaceAll("\0", "").trim();
    if (!text) throw new Problem(422, "Không tìm thấy nội dung bài viết.");
    return { text, url: page.url, source: "Bài viết web" };
  }
  if (!body.trim())
    throw new Problem(
      400,
      "Gửi chữ, ảnh, tin nhắn thoại hoặc PDF. Gõ /help để xem lệnh.",
    );
  return {
    text: body,
    url: /^https?:\/\/\S+$/i.test(body) ? sourceUrl(body) : "",
  };
}
export type CaptureReceipt = {
  kind: "note";
  id: string;
  drafts: string[];
  photoId?: string;
  duplicate?: boolean;
  unclassified?: boolean;
};
// Delimit externally supplied text from application-generated wiki links.
const plain = (text: string) => text.replace(wikiLink, "[[$1]]");
const tagKey = (value: string) => normalize(value).replace(/[\s._-]+/g, "");
function tagging(result: Analysis, known: string[]) {
  const labels = new Map(
    known
      .filter((t) => t.length <= 40 && !t.includes(","))
      .map((t) => [tagKey(t), t]),
  );
  const selected = new Map<string, string>();
  for (const t of cleanTags([result.project, ...result.tags])) {
    const key = tagKey(t);
    if (key && !selected.has(key)) selected.set(key, labels.get(key) ?? t);
  }
  return [...selected.values()].slice(0, 5);
}

// Prepare outside the write transaction. Only the final, short commit may mutate notes or drafts.
export async function prepareCapture(
  ctx: Context,
  services: Services,
  content: Content,
  now: string,
) {
  const { photo, text, source, url } = content;
  const metadata =
    services.ai && text && !photo?.duplicate
      ? await ctx.tx((db) => catalog(db, text))
      : undefined;
  let result: Analysis | undefined;
  if (services.ai && metadata) {
    try {
      result = await services.ai.classify({
        text,
        now: local(now).toISO()!,
        tags: metadata.tags,
        titles: metadata.related.map((n) => n.title),
      });
    } catch (e) {
      if (!(e instanceof Problem && e.code === "agy")) throw e;
    }
  }
  const analysis = result;
  return async (db: DB): Promise<CaptureReceipt> => {
    const current = photo ? await activeNote(db, photo.noteId) : undefined;
    const receipt: CaptureReceipt = {
      kind: "note",
      id: photo?.noteId ?? "",
      drafts: [],
      photoId: photo?.id,
    };
    if (photo?.duplicate) return { ...receipt, duplicate: true };
    if (current && (!text || current.version !== 1)) return receipt;
    const ids = new Set(
      (analysis?.links ?? [])
        .map((i) => metadata?.related[i - 1]?.id)
        .filter((id) => id && id !== current?.id),
    );
    const links = ids.size
      ? await db.q<{ id: string; title: string }>(
          "select id,title from notes where user_id=$1 and id=any($2::uuid[]) and deleted_at is null order by title,id",
          [db.userId, [...ids]],
        )
      : [];
    const tags = analysis ? tagging(analysis, metadata!.tags) : [];
    const note = await saveNote(
      db,
      {
        ...(current ? { version: current.version } : {}),
        title: analysis?.title ?? "",
        body_md: [
          analysis?.summary ? "Tóm tắt: " + plain(analysis.summary) : "",
          source,
          plain(text),
          ...links.map(mention),
        ]
          .filter(Boolean)
          .join("\n\n"),
        source_url: url ?? "",
        tags,
        state: photo || !tags.length ? "inbox" : (analysis?.state ?? "inbox"),
      },
      current?.id,
    );
    receipt.id = note.id;
    if (!analysis) return { ...receipt, unclassified: !!services.ai };
    for (const t of analysis.tasks) {
      receipt.drafts.push(
        await propose(
          db,
          services,
          {
            kind: "task",
            title: t.title,
            duration_min: t.durationMin,
            due_at: absolute(t.dueLocal),
          },
          note,
        ),
      );
    }
    for (const e of analysis.events) {
      receipt.drafts.push(
        await propose(
          db,
          services,
          {
            kind: "event",
            title: e.title,
            starts_at: absolute(e.startLocal)!,
            ends_at: absolute(e.endLocal)!,
          },
          note,
        ),
      );
    }
    return receipt;
  };
}
