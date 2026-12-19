import { z } from "zod";
import type { Note } from "@/domain/model";
import type { NotePatch } from "@/domain/note-batch";
import { cleanTags } from "@/domain/search";
import { Problem, type Body, type DB } from "@/server/core";
import { saveNote } from "@/server/notes";

const item = z.strictObject({
  id: z.uuid().toLowerCase(),
  version: z.int().positive(),
  patch: z.strictObject({
    state: z.enum(["library", "inbox"]).optional(),
    pinned: z.boolean().optional(),
    tags: z.array(z.string().refine((s) => !s.includes("\0"))).optional(),
  }),
});
const batch = z.strictObject({ items: z.array(item).min(1).max(20) });

type Target = Pick<
  Note,
  "id" | "version" | "state" | "pinned" | "tags" | "deleted_at"
>;

function sameTags(a: string[], b: string[]) {
  return a.length === b.length && a.every((tag, i) => tag === b[i]);
}

function changes(note: Target, patch: NotePatch) {
  const fields: NotePatch = {};
  if (patch.state !== undefined && patch.state !== note.state)
    fields.state = patch.state;
  if (patch.pinned !== undefined && patch.pinned !== note.pinned)
    fields.pinned = patch.pinned;
  if (patch.tags && !sameTags(note.tags, patch.tags)) {
    // saveNote cleans supplied tags, including on undo. Don't silently rewrite
    // a legacy array that can't survive that round trip.
    if (!sameTags(note.tags, cleanTags(note.tags)))
      throw new Problem(
        409,
        "Ghi chú có thẻ cũ chưa chuẩn hóa. Hãy mở ghi chú và chuẩn hóa thẻ trước khi sửa hàng loạt.",
      );
    const tags = cleanTags(patch.tags);
    if (!sameTags(tags, cleanTags(tags)))
      throw new Problem(400, "Hãy chuẩn hóa thẻ trước khi sửa hàng loạt.");
    if (!sameTags(note.tags, tags)) fields.tags = tags;
  }
  return fields;
}

// Dispatch runs the whole operation (including its replay record) in one tx.
export async function noteBatch(db: DB, body: Body) {
  const parsed = batch.safeParse(body);
  if (!parsed.success)
    throw new Problem(400, "Hãy chọn từ 1 đến 20 ghi chú và thay đổi hợp lệ.");
  const { items } = parsed.data;
  const ids = items.map(({ id }) => id);
  if (new Set(ids).size !== ids.length)
    throw new Problem(400, "Không được chọn trùng ghi chú.");

  const rows = await db.q<Target>(
    "select id,version,state,pinned,tags,deleted_at from notes " +
      "where user_id=$1 and id=any($2::uuid[]) order by id for update",
    [db.userId, ids],
  );
  const notes = new Map(rows.map((note) => [note.id, note]));
  const result: Pick<Note, "id" | "version">[] = [];
  for (const { id, version, patch } of items) {
    const note = notes.get(id);
    if (!note) throw new Problem(404, "Không tìm thấy ghi chú.");
    if (note.deleted_at || note.version !== version)
      throw new Problem(
        409,
        "Ghi chú đã thay đổi hoặc bị xóa. Hãy tải lại và chọn lại ghi chú.",
        "conflict",
      );
    const fields = changes(note, patch);
    const saved = Object.keys(fields).length
      ? await saveNote(db, { version, ...fields }, id)
      : note;
    result.push({ id, version: saved.version });
  }
  return { items: result };
}
