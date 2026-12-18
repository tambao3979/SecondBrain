import { strToU8, zipSync } from "fflate";
import type { Note, Task, Entry, Link, Attachment } from "@/domain/model";
import type { DB } from "./core";
import { Problem } from "./core";
import { readImage } from "./images";

const json = (data: unknown) => strToU8(JSON.stringify(data, null, 2));
export async function download(db: DB) {
  const notes = await db.q<Note>(
    "select id,version,title,tags,state,pinned,body_md,created_at,updated_at,source_url,deleted_at from notes order by id",
  );
  const tasks = await db.q<Task>(
    "select id,version,title,note_id,duration_min,priority,due_at,status,completed_at,created_at,updated_at from tasks order by id",
  );
  const entries = await db.q<Entry>(
    "select id,version,kind,title,starts_at,ends_at,task_id,note_id,locked,cancelled_at,dismissed_at,created_at,updated_at from calendar_entries order by id",
  );
  const links = await db.q<Link>(
    "select from_note_id,to_note_id from note_links order by from_note_id,to_note_id",
  );
  const images = await db.q<Attachment & { object_path: string }>(
    "select * from attachments where state='ready' order by id",
  );
  const files: Record<string, Uint8Array> = {
    "tasks.json": json(tasks),
    "calendar.json": json(entries),
    "links.json": json(links),
  };
  const list = notes.map((n) => {
    const { body_md, ...meta } = n,
      path = "notes/" + n.id + ".md";
    files[path] = strToU8("# " + n.title + "\n\n" + body_md + "\n");
    return { ...meta, path };
  });
  const pictures = [];
  for (const a of images) {
    if (a.object_path !== db.userId + "/" + a.id)
      throw new Problem(409, "Không thể kiểm tra chủ ảnh.");
    const path = "images/" + a.id + "." + a.mime.slice(6);
    files[path] = await readImage(a.object_path);
    pictures.push({
      id: a.id,
      note_id: a.note_id,
      path,
      mime: a.mime,
      byte_size: a.byte_size,
      sha256: a.sha256,
      created_at: a.created_at,
    });
  }
  files["manifest.json"] = json({
    format: 1,
    exported_at: db.now,
    counts: {
      notes: notes.length,
      images: images.length,
      tasks: tasks.length,
      calendar: entries.length,
      links: links.length,
    },
    notes: list,
    images: pictures,
  });
  return new Response(new Uint8Array(zipSync(files, { level: 1 })), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition":
        'attachment; filename="second-brain-' + db.now.slice(0, 10) + '.zip"',
    },
  });
}
