import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  absolute,
  reviewProblem,
  visionShape,
  visionResult,
  type Applied,
} from "@/domain/vision";
import type { Attachment, Run, Note } from "@/domain/model";
import { saveNote } from "./notes";
import { saveTask, saveEntry } from "./calendar";
import { Problem, type DB, type Body, type Context } from "./core";
import {
  prepareImage,
  digest,
  writeImage,
  readImage,
  removeImages,
} from "./storage";
import { analyzeImage, promptVersion, visionConfig } from "./vision";

export { readImage };
const missing = () => new Problem(404, "Không tìm thấy ảnh hoặc ghi chú.");
const stale = () =>
  new Problem(
    409,
    "Ghi chú đã thay đổi. Hãy kiểm tra bản mới rồi thử lại.",
    "version",
  );
const busy = () =>
  new Problem(409, "Đang xử lý. Vui lòng kiểm tra lại sau.", "running");
const id = z.uuid().toLowerCase();
type Image = Attachment & { object_path: string };
type Receipt = {
  id: string;
  noteId?: string;
  duplicate?: boolean;
  pending?: boolean;
};

// Only record IDs. Persist the intent before crossing a service boundary.
function operation(requestId: string, action: string, input: unknown) {
  const hash = digest(JSON.stringify(input));
  return {
    async get(db: DB): Promise<Receipt | undefined> {
      const [row] = await db.q<{
        action: string;
        input_hash: string;
        result_ids: Receipt;
      }>(
        "select action,input_hash,result_ids from operations where user_id=$1 and request_id=$2",
        [db.userId, requestId],
      );
      if (row && (row.action !== action || row.input_hash !== hash))
        throw new Problem(
          409,
          "Mã yêu cầu đã dùng cho thao tác khác.",
          "replay",
        );
      return row?.result_ids;
    },
    async start(db: DB, result: Receipt) {
      await db.q(
        "insert into operations(request_id,action,input_hash,result_ids) values($1,$2,$3,$4)",
        [requestId, action, hash, result],
      );
      return result;
    },
    async finish(db: DB, result: Receipt) {
      await db.q(
        "update operations set result_ids=$3 where user_id=$1 and request_id=$2",
        [db.userId, requestId, result],
      );
      return result;
    },
  };
}
async function note(db: DB, noteId: string, trash = false) {
  const [row] = await db.q<Note>(
    "select * from notes where user_id=$1 and id=$2",
    [db.userId, noteId],
  );
  if (!row || !!row.deleted_at !== trash) throw missing();
  return row;
}
async function image(db: DB, attachmentId: string) {
  const [row] = await db.q<Image>(
    `select a.* from attachments a join notes n on a.note_id=n.id and a.user_id=n.user_id
 where a.user_id=$1 and a.id=$2 and a.state='ready' and n.deleted_at is null`,
    [db.userId, attachmentId],
  );
  if (!row) throw missing();
  return row;
}
// If a client never retries a dropped upload, recover its orphan at the next
// upload. Claim only expired reservations; never touch a ready attachment.
async function recoverUpload(ctx: Context, requestId: string) {
  const abandoned = await ctx.tx(async (db) => {
    const [row] = await db.q<{ request_id: string; result_ids: Receipt }>(
      `select request_id,result_ids from operations
   where user_id=$1 and request_id<>$2 and action='attachments' and result_ids @> '{"pending":true}'
    and updated_at<now()-interval '2 minutes' order by updated_at limit 1`,
      [ctx.userId, requestId],
    );
    if (row)
      await db.q(
        `update operations set result_ids=result_ids - 'retry' where user_id=$1 and request_id=$2`,
        [ctx.userId, row.request_id],
      );
    return row;
  });
  if (!abandoned) return;
  try {
    await removeImages([ctx.userId + "/" + abandoned.result_ids.id]);
  } catch (error) {
    if (error instanceof Problem && error.code === "storage") return;
    throw error;
  }
  await ctx.tx((db) =>
    db.q(
      `delete from operations where user_id=$1 and request_id=$2 and result_ids @> '{"pending":true}'`,
      [ctx.userId, abandoned.request_id],
    ),
  );
}
async function upload(ctx: Context, body: Body) {
  const { requestId, noteId, file } = z
    .strictObject({ requestId: id, noteId: id.optional(), file: z.unknown() })
    .parse(body);
  const { bytes, mime, sha, input } = await prepareImage(file);
  await recoverUpload(ctx, requestId);
  const op = operation(requestId, "attachments", [noteId, input]);
  const find = async (db: DB) => {
    const [old] = await db.q<Image>(
      "select * from attachments where user_id=$1 and sha256=$2",
      [ctx.userId, sha],
    );
    if (old) return { id: old.id, noteId: old.note_id, duplicate: true };
  };
  // Pending receipts are durable cleanup handles even after process failure.
  // Claims expire only after the bounded storage request should have ended.
  const reserved = await ctx.tx(async (db) => {
    const previous = await op.get(db);
    if (previous && !previous.pending) return previous;
    if (noteId) await note(db, noteId);
    if (previous) {
      const claim = await db.q(
        `update operations set result_ids=result_ids - 'retry' where user_id=$1 and request_id=$2 and (updated_at<now()-interval '1 minute' or result_ids ? 'retry') returning id`,
        [ctx.userId, requestId],
      );
      if (!claim.length) throw busy();
      return previous;
    }
    return op.start(
      db,
      (await find(db)) ?? { id: randomUUID(), pending: true },
    );
  });
  if (!reserved.pending) return reserved;
  const path = ctx.userId + "/" + reserved.id;
  try {
    await writeImage(path, mime, bytes);
    const result = await ctx.tx(async (db) => {
      const pending = await op.get(db);
      if (!pending || !pending.pending || pending.id !== reserved.id)
        throw busy();
      const existing = await find(db);
      if (existing) return existing;
      const source = noteId
        ? await note(db, noteId)
        : await saveNote(db, { title: "Ảnh mới" });
      await db.q(
        `insert into attachments(id,note_id,object_path,mime,byte_size,sha256,state) values($1,$2,$3,$4,$5,$6,'ready')`,
        [reserved.id, source.id, path, mime, bytes.length, sha],
      );
      return op.finish(db, {
        id: reserved.id,
        noteId: source.id,
        duplicate: false,
      });
    });
    if (result.id !== reserved.id) {
      await removeImages([path]);
      await ctx.tx((db) => op.finish(db, result));
    }
    return result;
  } catch (error) {
    // Re-read before compensating: COMMIT may have succeeded even when the
    // database connection failed. Never delete a successfully attached file.
    const receipt = await ctx.tx((db) => op.get(db));
    if (receipt && !receipt.pending) return receipt;
    if (receipt?.id === reserved.id) {
      try {
        await removeImages([path]);
      } finally {
        await ctx.tx((db) =>
          db.q(
            `update operations set result_ids=result_ids || '{"retry":true}'::jsonb where user_id=$1 and request_id=$2 and result_ids @> '{"pending":true}'`,
            [ctx.userId, requestId],
          ),
        );
      }
    }
    throw error;
  }
}

async function purge(ctx: Context, noteId: string, body: Body) {
  const { requestId, version } = z
    .strictObject({ requestId: id, version: z.number().int().positive() })
    .parse(body);
  const op = operation(requestId, "purge", [noteId, version]);
  const paths = await ctx.tx(async (db) => {
    const receipt = await op.get(db);
    if (receipt && !receipt.pending) return null;
    if ((await note(db, noteId, true)).version !== version) throw stale();
    if (!receipt) await op.start(db, { id: noteId, pending: true });
    return (
      await db.q<Image>(
        `update attachments set state='deleting' where user_id=$1 and note_id=$2 returning object_path`,
        [ctx.userId, noteId],
      )
    ).map((row) => row.object_path);
  });
  if (paths) {
    try {
      await removeImages(paths);
    } catch {
      throw new Problem(
        503,
        "Chưa xóa xong tệp ảnh. Hãy thử lại từ thùng rác.",
        "storage",
      );
    }
    await ctx.tx(async (db) => {
      const [current] = await db.q<Note>(
        "select version,deleted_at from notes where user_id=$1 and id=$2",
        [ctx.userId, noteId],
      );
      if (current) {
        if (!current.deleted_at || current.version !== version) throw stale();
        // Composite foreign keys cascade links, attachments and runs, and
        // null only the source column on independent tasks/calendar entries.
        await db.q("delete from notes where user_id=$1 and id=$2", [
          ctx.userId,
          noteId,
        ]);
      }
      await op.finish(db, { id: noteId });
    });
  }
  return { id: noteId };
}

async function analyze(ctx: Context, body: Body) {
  const { requestId, attachmentId, mode } = z
    .strictObject({
      requestId: id,
      attachmentId: id,
      mode: z.enum(["mock", "live"]).optional(),
    })
    .parse(body);
  const op = operation(requestId, "analysis", [attachmentId, mode]);
  const job = await ctx.tx(async (db) => {
    await db.q(
      `update analysis_runs set status='failed',error_code='timeout' where user_id=$1 and status='running' and created_at<now()-interval '2 minutes'`,
      [ctx.userId],
    );
    const prior = await op.get(db);
    if (prior) {
      const [run] = await db.q<Run>(
        "select status,error_code from analysis_runs where user_id=$1 and id=$2",
        [ctx.userId, prior.id],
      );
      if (!run) throw missing();
      return {
        replay: {
          id: prior.id,
          status: run.status,
          error_code: run.error_code,
        },
      };
    }
    const source = await image(db, attachmentId);
    const [profile] = await db.q(
      "select ai_enabled from profiles where user_id=$1",
      [ctx.userId],
    );
    if (!profile.ai_enabled)
      throw new Problem(
        403,
        "Bật phân tích ảnh trong Cài đặt trước.",
        "disabled",
      );
    const config = visionConfig();
    if ((mode ?? "mock") !== config.mode)
      throw new Problem(
        409,
        "Chế độ phân tích đã thay đổi. Kiểm tra rồi thử lại.",
      );
    const [active] = await db.q(
      `select id from analysis_runs where user_id=$1 and attachment_id=$2 and status='running'`,
      [ctx.userId, attachmentId],
    );
    if (active) throw busy();
    const [quota] = await db.q(
      `select count(*)::int as used from operations where user_id=$1 and action='analysis' and created_at>=date_trunc('day',now(),'Asia/Ho_Chi_Minh')`,
      [ctx.userId],
    );
    if (quota.used >= 10)
      throw new Problem(429, "Đã hết 10 lượt phân tích hôm nay.", "quota");
    const [run] = await db.q<Run>(
      `insert into analysis_runs(attachment_id,request_id,status,model,prompt_version) values($1,$2,'running',$3,$4) returning id`,
      [attachmentId, requestId, config.model, promptVersion],
    );
    await op.start(db, { id: run.id });
    return { source, config, runId: run.id };
  });
  if (job.replay) return job.replay;
  const { source, config, runId } = job;
  try {
    const result = await analyzeImage(
      await readImage(source.object_path),
      source.mime,
      config,
    );
    await ctx.tx(async (db) => {
      const applied = await db.q(
        `update analysis_runs set status='draft',result_json=$3 where user_id=$1 and id=$2 and status='running' returning id`,
        [ctx.userId, runId, result],
      );
      if (!applied.length)
        throw new Problem(409, "Lượt phân tích đã kết thúc.");
    });
    return { id: runId, status: "draft" };
  } catch (error) {
    await ctx.tx((db) =>
      db.q(
        `update analysis_runs set status='failed',error_code=$3 where user_id=$1 and id=$2 and status='running'`,
        [ctx.userId, runId, error instanceof Problem ? error.code : "failed"],
      ),
    );
    throw error;
  }
}

export async function imagesApi(
  ctx: Context,
  path: string,
  method: string,
  body: Body,
): Promise<unknown> {
  const parts = path.split("/");
  if (method === "POST") {
    if (path === "attachments") return upload(ctx, body);
    if (path === "analysis") return analyze(ctx, body);
    if (parts.length === 3 && parts[0] === "notes" && parts[2] === "purge")
      return purge(ctx, id.parse(parts[1]), body);
  }
  if (method === "GET" && parts.length === 2 && parts[0] === "attachments") {
    const row = await ctx.tx((db) => image(db, id.parse(parts[1])));
    const data = await readImage(row.object_path);
    return new Response(data as Uint8Array<ArrayBuffer>, {
      headers: {
        "Content-Type": row.mime,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Cross-Origin-Resource-Policy": "same-origin",
      },
    });
  }
  throw missing();
}

const flag = z.boolean(),
  flags = z.array(flag).max(30);
const confirmation = z.strictObject({
  noteVersion: z.number().int().positive(),
  zoneChecked: flag,
  edited: visionShape,
  selected: z.strictObject({
    title: flag,
    text: flag,
    description: flag,
    summary: flag,
    tags: flags,
    decisions: flags,
    tasks: flags,
    events: flags,
  }),
});
export async function confirmApi(
  db: DB,
  path: string,
  method: string,
  body: Body,
) {
  const [root, key, action, ...rest] = path.split("/");
  if (
    method !== "POST" ||
    root !== "analysis" ||
    rest.length ||
    !["confirm", "dismiss"].includes(action)
  )
    throw missing();
  const [run] = await db.q<Run & { result_ids: Applied }>(
    "select * from analysis_runs where user_id=$1 and id=$2 for update",
    [db.userId, id.parse(key)],
  );
  if (!run) throw missing();
  if (run.status === "applied" && action === "confirm") return run.result_ids;
  if (run.status === "dismissed" && action === "dismiss") return { id: run.id };
  if (run.status !== "draft")
    throw new Problem(409, "Bản nháp không còn chờ duyệt.");
  const source = await image(db, run.attachment_id);
  if (action === "dismiss") {
    await db.q(
      `update analysis_runs set status='dismissed',result_json=null where user_id=$1 and id=$2`,
      [db.userId, run.id],
    );
    return { id: run.id };
  }
  const original = visionResult.parse(run.result_json);
  const request = confirmation.parse(body),
    { edited: d, selected: s, noteVersion } = request;
  const issue = reviewProblem(request, original);
  if (issue) throw new Problem(400, issue);
  const current = await note(db, source.note_id);
  if (current.version !== noteVersion) throw stale();
  const lines: string[] = [];
  const rename = s.title && current.title === "Ảnh mới" && !current.body_md;
  if (s.title && !rename) lines.push("## " + d.title);
  if (s.description) lines.push(d.description);
  if (s.text) lines.push(d.text);
  if (s.summary) lines.push("Tóm tắt: " + d.summary);
  d.decisions.forEach((value, i) => {
    if (s.decisions[i]) lines.push("Quyết định: " + value);
  });
  const tags = d.tags.filter((_, i) => s.tags[i]);
  if (rename || lines.length || tags.length)
    await saveNote(
      db,
      {
        version: noteVersion,
        ...(rename ? { title: d.title } : {}),
        body_md: [current.body_md, ...lines].filter(Boolean).join("\n\n"),
        tags: [...new Set([...current.tags, ...tags])],
      },
      current.id,
    );
  const result: Applied = { noteId: current.id, taskIds: [], eventIds: [] };
  for (const [i, t] of d.tasks.entries())
    if (s.tasks[i]) {
      const task = await saveTask(db, {
        title: t.title,
        duration_min: t.durationMin,
        priority: 2,
        due_at: absolute(t.dueLocal),
        note_id: current.id,
      });
      result.taskIds.push(task.id);
    }
  for (const [i, e] of d.events.entries())
    if (s.events[i]) {
      const entry = await saveEntry(db, {
        title: e.title,
        starts_at: absolute(e.startLocal),
        ends_at: absolute(e.endLocal),
        note_id: current.id,
      });
      result.eventIds.push(entry.id);
    }
  await db.q(
    `update analysis_runs set status='applied',result_json=null,applied_at=now(),result_ids=$3 where user_id=$1 and id=$2`,
    [db.userId, run.id, result],
  );
  return result;
}
