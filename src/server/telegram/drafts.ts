import { z } from "zod";
import { ZONE, type Note, type PendingProposal } from "@/domain/model";
import { parseQuickInput } from "@/domain/quick-input";
import { local } from "@/domain/today";
import { cleanTags } from "@/domain/search";
import { Problem, type DB } from "@/server/core";
import { saveTask, saveEntry } from "@/server/calendar";
import { saveNote } from "@/server/notes";
import { button, type Reply } from "./api";

export type Owner = { botId: number; chatId: number };
const task = z.strictObject({
  kind: z.literal("task"),
  title: z.string().trim().min(1).max(250),
  duration_min: z.int().min(15).max(480).multipleOf(15),
  due_at: z.iso.datetime().nullable(),
});
const event = z.strictObject({
  kind: z.literal("event"),
  title: task.shape.title,
  starts_at: z.iso.datetime(),
  ends_at: z.iso.datetime(),
});
const draft = z.discriminatedUnion("kind", [
  task,
  event,
  z.strictObject({
    kind: z.literal("tags"),
    tags: z.array(z.string().min(1).max(40)).min(1).max(15),
  }),
]);
export type Proposal = z.infer<typeof draft>;

export function quick(command: string, body: string, now: string): Proposal {
  const isTask = command === "/task";
  const invalid = () =>
    new Problem(
      400,
      isTask
        ? "Mẫu: /task Viết báo cáo 45p hạn mai 15h hoặc /task Mua sách"
        : "Mẫu: /lich Họp khách hàng mai 9h-10h",
    );
  if (!body || body.length > 350 || /[\r\n]/.test(body)) throw invalid();
  let p = parseQuickInput(body, now, ZONE);
  if (!isTask) {
    if (
      p.kind !== "event" ||
      !p.title ||
      p.title.length > 250 ||
      !p.starts_at ||
      p.warnings.length
    )
      throw invalid();
    const ends_at =
      p.ends_at ?? new Date(Date.parse(p.starts_at) + 3600000).toISOString();
    return { kind: "event", title: p.title, starts_at: p.starts_at, ends_at };
  }
  if (p.kind === "event") {
    if (!p.starts_at || p.warnings.length || p.ends_at) throw invalid();
    // Also accept “Viết báo cáo 45p mai 15h” without the explicit “hạn”.
    const normalized = body.normalize("NFC").trim().replace(/\s+/gu, " ");
    p = parseQuickInput(
      p.title + " hạn " + normalized.slice(p.title.length).trim(),
      now,
    );
  } else if (p.kind === "note") {
    if (/(?:^|\s)hạn(?:\s|$)/iu.test(body)) throw invalid();
    p = parseQuickInput(body + " hạn", now);
    if (
      p.kind !== "task" ||
      p.warnings.length ||
      !p.title ||
      p.title.length > 250
    )
      throw invalid();
    return {
      kind: "task",
      title: p.title,
      duration_min: p.duration_min!,
      due_at: null,
    };
  }
  if (
    !p.title ||
    p.title.length > 250 ||
    p.missing.length ||
    p.warnings.length ||
    !p.duration_min ||
    !p.due_at
  )
    throw invalid();
  return {
    kind: "task",
    title: p.title,
    duration_min: p.duration_min,
    due_at: p.due_at,
  };
}

export async function activeNote(db: DB, id: string) {
  const [note] = await db.q<Note>(
    "select id,version,title,tags,body_md,state,source_url from notes where user_id=$1 and id=$2 and deleted_at is null",
    [db.userId, id],
  );
  if (!note) throw new Problem(404, "Ghi chú không còn khả dụng.");
  return note;
}
export async function propose(
  db: DB,
  owner: Owner,
  value: Proposal,
  note?: Note,
) {
  const [row] = await db.q<{ id: string }>(
    "insert into telegram_drafts(bot_id,chat_id,note_id,note_version,payload) values($1,$2,$3,$4,$5) returning id",
    [owner.botId, owner.chatId, note?.id, note?.version, draft.parse(value)],
  );
  return row.id;
}
// Web identity comes from the authenticated DB context, never from request fields.
// A Telegram request additionally has to match its exact bot and private chat.
type Scope = Owner | "workspace";
type DraftRow = {
  id: string;
  note_id: string | null;
  note_version: number | null;
  note_title: string | null;
  current_version: number | null;
  expires_at: string;
  payload: unknown;
};
function pending(db: DB, scope: Scope, id?: string, offset = 0) {
  const web = scope === "workspace";
  return db.q<DraftRow>(
    `select d.id,d.payload,d.note_id,d.note_version,d.expires_at,
            n.title as note_title,n.version as current_version
       from telegram_drafts d
       left join notes n on n.user_id=d.user_id and n.id=d.note_id
      where d.user_id=$1 and d.expires_at>statement_timestamp()
        and ($2::boolean or (d.bot_id=$3 and d.chat_id=$4))
        and ($5::uuid is null or d.id=$5) and n.deleted_at is null
      order by d.expires_at,d.id limit $6 offset $7`,
    [
      db.userId,
      web,
      web ? null : scope.botId,
      web ? null : scope.chatId,
      id ?? null,
      web ? null : proposalPageSize + 1,
      offset,
    ],
  );
}
const stamp = (s: string) => local(s).toFormat("dd/MM/yyyy HH:mm");
export const proposalPageSize = 8;
function card(row: DraftRow): PendingProposal {
  const p = draft.parse(row.payload);
  return {
    id: row.id,
    kind: p.kind,
    title: p.kind === "tags" ? "Thay toàn bộ thẻ" : p.title,
    detail:
      p.kind === "task"
        ? p.duration_min +
          " phút · " +
          (p.due_at ? "Hạn " + stamp(p.due_at) : "Không có hạn")
        : p.kind === "event"
          ? stamp(p.starts_at) + " – " + stamp(p.ends_at)
          : p.tags.map((t) => "#" + t).join(" · "),
    expiresAt: row.expires_at,
    noteId: row.note_id,
    noteTitle: row.note_title,
    outdated: row.current_version !== row.note_version,
  };
}
export async function pendingProposals(db: DB, scope: Scope, offset = 0) {
  return (await pending(db, scope, undefined, offset)).map(card);
}
export async function preview(
  db: DB,
  owner: Owner,
  id: string,
): Promise<Reply | undefined> {
  const [row] = await pending(db, owner, id);
  if (!row) return;
  const item = card(row);
  const skip = button("Bỏ qua", "no:" + id);
  return {
    text: [
      (item.kind === "task"
        ? "Việc: "
        : item.kind === "event"
          ? "Lịch: "
          : "") + item.title,
      item.detail,
      item.noteTitle ? "Ghi chú: " + item.noteTitle : "",
      item.outdated
        ? "Ghi chú nguồn đã thay đổi. Hãy gửi lệnh mới."
        : "Chưa áp dụng · hết hạn " + stamp(item.expiresAt) + " (giờ Việt Nam)",
    ]
      .filter(Boolean)
      .join("\n"),
    buttons: [item.outdated ? [skip] : [button("Xác nhận", "yes:" + id), skip]],
  };
}
export async function decide(
  db: DB,
  owner: Scope,
  id: string,
  approve: boolean,
) {
  // The workspace lock is held until the draft deletion and its effect both commit.
  const [row] = await pending(db, owner, id);
  if (!row) throw new Problem(409, "Đề xuất đã được xử lý hoặc hết hạn.");
  await db.q("delete from telegram_drafts where user_id=$1 and id=$2", [
    db.userId,
    id,
  ]);
  if (!approve) return "cancelled" as const;
  const proposal = draft.parse(row.payload);
  const note = row.note_id ? await activeNote(db, row.note_id) : null;
  if (note && note.version !== row.note_version)
    throw new Problem(
      409,
      "Ghi chú nguồn đã thay đổi. Hãy xem lại và gửi lệnh mới.",
    );
  if (proposal.kind === "tags") {
    if (!note) throw new Problem(404, "Không tìm thấy ghi chú.");
    await saveNote(
      db,
      { tags: cleanTags(proposal.tags), version: note.version },
      note.id,
    );
  } else if (proposal.kind === "task") {
    await saveTask(db, {
      title: proposal.title,
      duration_min: proposal.duration_min,
      due_at: proposal.due_at,
      note_id: row.note_id,
    });
  } else {
    await saveEntry(db, {
      title: proposal.title,
      starts_at: proposal.starts_at,
      ends_at: proposal.ends_at,
      note_id: row.note_id,
    });
  }
  return proposal.kind;
}
