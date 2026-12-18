import { z } from "zod";
import type { Note } from "@/domain/model";
import {
  cleanTags,
  defaultTitle,
  indexText,
  linkedIds,
  normalize,
  searchNotes,
  sourceUrl,
} from "@/domain/search";
import { Problem, type DB, type Body } from "@/server/core";

const text = z.string().refine((s) => !s.includes("\0"));
const fields = {
  title: text.trim().max(250).optional(),
  body_md: text.optional(),
  pinned: z.boolean().optional(),
  tags: z.array(text).optional(),
  state: z.enum(["inbox", "library"]).optional(),
  source_url: text.trim().optional(),
};
const create = z.strictObject(fields);
const update = z.strictObject({
  ...fields,
  version: z.int().positive(),
  deleted_at: z.literal(true).nullable().optional(),
});
const search = z.strictObject({
  q: text.optional(),
  tag: text.optional(),
  state: fields.state,
  cursor: z.coerce.number().int().nonnegative().optional(),
});
const columns =
  "id, version, title, body_md, pinned, tags, state, source_url, created_at, updated_at, deleted_at";

async function getNote(db: DB, id: string) {
  const [note] = await db.q<Note>(
    "select " + columns + " from notes where user_id=$1 and id=$2",
    [db.userId, id],
  );
  if (!note) throw new Problem(404, "Không tìm thấy ghi chú.");
  return note;
}

function conflict(latest: Note) {
  return new Problem(
    409,
    "Ghi chú đã thay đổi ở nơi khác. Hãy so sánh hai bản trước khi lưu.",
    "conflict",
    { latest },
  );
}

async function syncLinks(db: DB, note: Note) {
  const args = [db.userId, note.id, linkedIds(note.body_md)];
  await db.q(
    "delete from note_links where user_id=$1 and from_note_id=$2 and not (to_note_id=any($3::uuid[]))",
    args,
  );
  // A pasted or stale UUID is just text unless it resolves in this workspace.
  // Keep the relation through soft deletion so restore works in both directions.
  await db.q(
    "insert into note_links(user_id,from_note_id,to_note_id) " +
      "select user_id,$2,id from notes where user_id=$1 and id<>$2 and id=any($3::uuid[]) on conflict do nothing",
    args,
  );
}

export async function saveNote(db: DB, body: Body, id?: string): Promise<Note> {
  const patch = id === undefined ? undefined : update.parse(body);
  const input = patch ?? create.parse(body);
  const old =
    id === undefined ? undefined : await getNote(db, z.uuid().parse(id));
  if (old && patch) {
    if (old.version !== patch.version) throw conflict(old);
    if (old.deleted_at && patch.deleted_at !== null)
      throw new Problem(409, "Hãy khôi phục ghi chú trước khi chỉnh sửa.");
    if (old.deleted_at) {
      const [purging] = await db.q(
        "select 1 from attachments where user_id=$1 and note_id=$2 and state='deleting' limit 1",
        [db.userId, old.id],
      );
      if (purging)
        throw new Problem(
          409,
          "Ghi chú đang được xóa hẳn. Không thể khôi phục.",
        );
    }
  }
  const body_md = input.body_md ?? old?.body_md ?? "";
  const title = (input.title ?? old?.title) || defaultTitle(body_md);
  if (!title) throw new Problem(400, "Hãy nhập tiêu đề hoặc nội dung ghi chú.");
  const tags = input.tags ? cleanTags(input.tags) : (old?.tags ?? []);
  const source_url = input.source_url ?? old?.source_url ?? "";
  if (source_url && !sourceUrl(source_url))
    throw new Problem(
      400,
      "URL nguồn phải dùng http:// hoặc https:// và không chứa thông tin đăng nhập.",
    );
  const values = [
    db.userId,
    title,
    body_md,
    tags,
    source_url,
    input.state ?? old?.state ?? "inbox",
    input.pinned ?? old?.pinned ?? false,
    indexText({ title, body_md, tags, source_url }),
  ];
  let note: Note;
  if (old && patch) {
    const [saved] = await db.q<Note>(
      "update notes set title=$2,body_md=$3,tags=$4,source_url=$5,state=$6,pinned=$7,search_text=$8,deleted_at=$9 " +
        "where user_id=$1 and id=$10 and version=$11 returning " +
        columns,
      [...values, patch.deleted_at ? db.now : null, old.id, patch.version],
    );
    if (!saved) throw conflict(await getNote(db, old.id));
    note = saved;
  } else {
    const [created] = await db.q<Note>(
      "insert into notes(user_id,title,body_md,tags,source_url,state,pinned,search_text) " +
        "values ($1,$2,$3,$4,$5,$6,$7,$8) returning " +
        columns,
      values,
    );
    note = created;
  }
  if (body_md !== (old?.body_md ?? "")) await syncLinks(db, note);
  return note;
}

export async function notesApi(
  db: DB,
  path: string,
  method: string,
  body: Body,
) {
  if (method === "POST" && path === "notes") return saveNote(db, body);
  const route = /^notes\/([^/]+)$/.exec(path);
  if (route && method === "PATCH") return saveNote(db, body, route[1]);
  if (route && method === "GET") return getNote(db, z.uuid().parse(route[1]));
  if (method === "GET" && path === "search") {
    const filters = search.parse(body);
    const notes = await db.q<Note>(
      "select " +
        columns +
        " from notes where user_id=$1 and deleted_at is null " +
        "and strpos(search_text,$2)>0 and ($3::text is null or state=$3)",
      [db.userId, normalize(filters.q ?? ""), filters.state ?? null],
    );
    const result = searchNotes(notes, filters);
    return {
      ...result,
      items: result.items.map(({ note, snippet }) => ({
        id: note.id,
        title: note.title,
        snippet,
      })),
    };
  }
  throw new Problem(404, "Không tìm thấy đường dẫn.");
}
