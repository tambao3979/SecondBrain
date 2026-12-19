import { z } from "zod";

// Keep a single checkpoint per dialog, in the tab only. No files, rendered
// HTML, server snapshots, or arbitrary fetch paths belong in recovery data.
const prefix = "second-brain:recovery:v1:";
const version = z.int().positive();
const draft = z.strictObject({
  title: z.string(),
  body_md: z.string(),
  source_url: z.string(),
  tags: z.string(),
  pinned: z.boolean(),
  state: z.enum(["inbox", "library"]),
});
const editor = z.strictObject({
  version,
  draft,
  pending: z
    .strictObject({
      requestId: z.uuid(),
      intent: z.enum(["edit", "copy", "trash"]),
      // Omitted when the in-flight snapshot is still the tip of the queue.
      draft: draft.optional(),
    })
    .optional(),
});
const capture = z.strictObject({
  body: z.string(),
  target: z.strictObject({ id: z.uuid(), version }).optional(),
  pending: z
    .strictObject({
      requestId: z.uuid(),
      body: z.string().optional(),
    })
    .optional(),
  conflict: z.boolean().optional(),
});
export type NoteRecovery = z.infer<typeof editor>;
export type CaptureRecovery = z.infer<typeof capture>;

let generation = 0;

export type RecoverySlot<T> = {
  read(): T | undefined;
  save(record?: T): boolean;
};

function slot<T>(key: string, schema: z.ZodType<T>): RecoverySlot<T> {
  const opened = generation;
  return {
    read(): T | undefined {
      try {
        if (typeof window === "undefined") return;
        const raw = window.sessionStorage.getItem(key);
        if (raw) return schema.safeParse(JSON.parse(raw)).data;
      } catch {
        // Blocked sessionStorage, SSR, or a damaged record.
      }
    },
    save(record?: T): boolean {
      // A late response must not repopulate a signed-out workspace.
      if (opened !== generation) return false;
      try {
        if (record) window.sessionStorage.setItem(key, JSON.stringify(record));
        else window.sessionStorage.removeItem(key);
        return true;
      } catch {
        return false;
      }
    },
  };
}

export function captureSlot(workspaceId: string) {
  return slot(prefix + encodeURIComponent(workspaceId) + ":capture", capture);
}
export function noteSlot(workspaceId: string, noteId: string) {
  return slot(
    prefix +
      encodeURIComponent(workspaceId) +
      ":note:" +
      encodeURIComponent(noteId),
    editor,
  );
}
export function hasCaptureRecovery(workspaceId: string): boolean {
  return !!captureSlot(workspaceId).read();
}
export function hasNoteRecovery(workspaceId: string, noteId: string): boolean {
  return !!noteSlot(workspaceId, noteId).read();
}
export function clearRecovery() {
  generation++;
  try {
    const { sessionStorage } = window;
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const key = sessionStorage.key(i);
      if (key?.startsWith(prefix)) sessionStorage.removeItem(key);
    }
  } catch {
    // A storage policy must not prevent logout.
  }
}
