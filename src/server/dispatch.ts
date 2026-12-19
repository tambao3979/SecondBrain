import { createHash } from "node:crypto";
import { z } from "zod";
import { Problem, type Body, type DB, type Context } from "./core";
import { notesApi } from "./notes";
import { noteBatch } from "./note-batch";
import { decide } from "./telegram/drafts";
import { calendarApi } from "./calendar";
import { plannerApi } from "./planner";
import { imagesApi, confirmApi } from "./images";
import { updateProfile, workspace } from "./workspace";
import { download } from "./export";

function action(
  db: DB,
  path: string,
  method: string,
  body: Body,
  email: string,
) {
  if (path === "workspace" && method === "GET") return workspace(db, email);
  if (path === "export" && method === "GET") return download(db);
  if (path === "profile" && method === "PATCH") return updateProfile(db, body);
  if (path === "note-batch" && method === "POST") return noteBatch(db, body);
  if (path === "proposals/decide" && method === "POST") {
    const { id, approve } = z
      .strictObject({ id: z.uuid(), approve: z.boolean() })
      .parse(body);
    return decide(db, "workspace", id, approve).then((kind) => ({ id, kind }));
  }
  if (path === "search" || /^notes(?:\/[^/]+)?$/.test(path))
    return notesApi(db, path, method, body);
  if (/^(tasks|calendar)(?:\/[^/]+)?$/.test(path))
    return calendarApi(db, path, method, body);
  if (/^planner\/(preview|apply)$/.test(path) && method === "POST")
    return plannerApi(db, path, method, body);
  if (/^analysis\/[^/]+\/(confirm|dismiss)$/.test(path) && method === "POST")
    return confirmApi(db, path, method, body);
  throw new Problem(404, "Đường dẫn không tồn tại.");
}
// Store stable identifiers only: operation history must not retain deleted notes or drafts.
const tables = {
  notes: "notes",
  tasks: "tasks",
  calendar: "calendar_entries",
  profile: "profiles",
};
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  return value && typeof value === "object"
    ? Object.fromEntries(
        Object.entries(value)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([k, v]) => [k, canonical(v)]),
      )
    : value;
}
export async function dispatch(
  ctx: Context,
  path: string,
  method: string,
  input: Body,
  email = "",
) {
  if (
    (method === "POST" &&
      (path === "attachments" ||
        path === "analysis" ||
        /^notes\/[^/]+\/purge$/.test(path))) ||
    (method === "GET" && /^attachments\/[^/]+$/.test(path))
  )
    return imagesApi(ctx, path, method, input);
  const { requestId, ...body } = input;
  return ctx.tx(async (db) => {
    const run = () => action(db, path, method, body, email);
    if (method === "GET" || path === "planner/preview") return run();
    const id = z.uuid().parse(requestId),
      key = method + " " + path,
      hash = createHash("sha256")
        .update(JSON.stringify(canonical(body)))
        .digest("hex");
    const [prior] = await db.q("select * from operations where request_id=$1", [
      id,
    ]);
    const kind = path.split("/")[0];
    const table = Object.hasOwn(tables, kind)
      ? tables[kind as keyof typeof tables]
      : null;
    if (prior) {
      if (prior.action !== key || prior.input_hash !== hash)
        throw new Problem(
          409,
          "Mã yêu cầu đã dùng cho nội dung khác.",
          "request_conflict",
        );
      if (!table) return prior.result_ids;
      const [row] = await db.q(
        "select * from " +
          table +
          " where " +
          (kind === "profile" ? "user_id" : "id") +
          "=$1",
        [prior.result_ids.id],
      );
      if (!row || row.version !== prior.result_ids.version)
        throw new Problem(
          409,
          "Mục này đã thay đổi. Hãy tải lại để so sánh.",
          "conflict",
          { latest: row },
        );
      if (kind === "notes") {
        delete row.user_id;
        delete row.search_text;
      }
      return row;
    }
    const result = await run();
    const row = result as { id: string; version: number };
    const stored = table
      ? { id: kind === "profile" ? db.userId : row.id, version: row.version }
      : result;
    await db.q(
      "insert into operations(request_id,action,input_hash,result_ids) values($1,$2,$3,$4)",
      [id, key, hash, JSON.stringify(stored)],
    );
    return result;
  });
}
