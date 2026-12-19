import type { Note } from "@/domain/model";
import { api, ApiError, message } from "@/features/client";
import { cleanTags, defaultTitle } from "@/domain/search";
import { noteSlot, type NoteRecovery, type RecoverySlot } from "./recovery";

function editable(note: Note) {
  const { title, body_md, pinned, state, source_url, tags } = note;
  return { title, body_md, pinned, state, source_url, tags: tags.join(", ") };
}

type Draft = NoteRecovery["draft"];
type Snapshot = {
  draft: Draft;
  dirty: boolean;
  saving: boolean;
  error: string;
  latest?: Note;
  recovery?: NoteRecovery;
  storageFailed?: boolean;
  locked: boolean;
};

type Mutation = Required<NonNullable<NoteRecovery["pending"]>>;

function send(
  id: string,
  version: number,
  { draft, requestId, intent }: Mutation,
) {
  const values = { ...draft, tags: draft.tags.split(",") };
  return intent === "copy"
    ? api<Note>("notes", { ...values, requestId })
    : api<Note>(
        "notes/" + id,
        {
          ...values,
          version,
          requestId,
          ...(intent === "trash" ? { deleted_at: true } : {}),
        },
        "PATCH",
      );
}

// The immediately following version may be our own lost response. Even a
// match only permits replay with the OLD version and the original request ID;
// the server's operation log, not a content comparison, decides ownership.
function matches(note: Note, draft: Draft) {
  const tags = cleanTags(draft.tags.split(","));
  return (
    note.body_md === draft.body_md &&
    note.title === (draft.title.trim() || defaultTitle(draft.body_md)) &&
    note.pinned === draft.pinned &&
    note.state === draft.state &&
    note.source_url === draft.source_url.trim() &&
    note.tags.length === tags.length &&
    tags.every((tag, i) => tag === note.tags[i])
  );
}

// One editor per dialog. Keep the in-flight snapshot separate from the mutable
// tip of the queue; slow responses must never replace newer keystrokes.
export class NoteDraft {
  private value: Snapshot;
  private listeners = new Set<() => void>();
  private timer?: ReturnType<typeof setTimeout>;
  private pending?: Mutation;
  private running?: Promise<boolean>;
  private readonly slot: RecoverySlot<NoteRecovery>;
  private version: number;
  private refreshNeeded = false;

  constructor(
    private base: Note,
    private refresh: () => Promise<void>,
    workspaceId: string,
  ) {
    this.version = base.version;
    this.slot = noteSlot(workspaceId, base.id);
    this.value = {
      recovery: this.slot.read(),
      draft: editable(base),
      dirty: false,
      saving: false,
      error: "",
      locked: false,
    };
  }
  snapshot = () => this.value;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private publish(change: Partial<Snapshot>) {
    this.value = { ...this.value, ...change };
    this.listeners.forEach((fn) => fn());
  }
  private checkpoint(change: Partial<Snapshot>) {
    const draft = change.draft ?? this.value.draft;
    const dirty = change.dirty ?? this.value.dirty;
    const pending = this.pending;
    const ok = this.slot.save(
      dirty
        ? {
            version: this.version,
            draft,
            pending: pending && {
              requestId: pending.requestId,
              intent: pending.intent,
              draft: pending.draft === draft ? undefined : pending.draft,
            },
          }
        : undefined,
    );
    this.publish({ ...change, storageFailed: !ok });
  }
  discard = () => {
    if (this.value.recovery) this.checkpoint({ recovery: undefined });
  };
  restore = () => {
    const record = this.value.recovery;
    if (!record) return;
    const { draft, pending, version } = record;
    this.version = version;
    const sent = pending?.draft ?? draft;
    const replay =
      pending?.intent === "edit" &&
      this.base.version === version + 1 &&
      matches(this.base, sent);
    // Restoring text is not permission to trash a note. A pending copy, on
    // the other hand, must retain its identity, even if the original changed.
    const copy = pending?.intent === "copy";
    const conflict =
      !copy &&
      (this.base.deleted_at !== null ||
        (version !== this.base.version && !replay));
    if (!conflict && pending && pending.intent !== "trash") {
      this.pending = { ...pending, draft: sent };
    }
    this.checkpoint({
      recovery: undefined,
      dirty: true,
      draft,
      locked: copy,
      latest: conflict ? this.base : undefined,
      error: conflict
        ? "Ghi chú đã thay đổi. Hãy so sánh hai bản trước khi lưu."
        : copy
          ? "Chưa xác nhận được lần lưu bản sao. Thử lại để kiểm tra."
          : "",
    });
    if (!conflict && !copy) this.timer = setTimeout(this.flush, 700);
  };
  change = (fields: Partial<Draft>) => {
    if (this.value.locked || this.value.recovery) return;
    this.checkpoint({ draft: { ...this.value.draft, ...fields }, dirty: true });
    clearTimeout(this.timer);
    if (!this.value.latest) this.timer = setTimeout(this.flush, 700);
  };
  reload = () => {
    if (!this.value.latest || this.value.latest.deleted_at) return;
    this.base = this.value.latest;
    this.version = this.base.version;
    this.checkpoint({
      draft: editable(this.base),
      latest: undefined,
      dirty: false,
      error: "",
    });
    this.refreshNeeded = true;
    void this.flush();
  };
  overwrite = () => {
    if (!this.value.latest || this.value.latest.deleted_at) return;
    this.base = this.value.latest;
    this.version = this.base.version;
    this.publish({ latest: undefined });
    return this.flush();
  };
  leave = async () => {
    if (!this.value.dirty && !this.running && !this.refreshNeeded) return true;
    if ((!this.value.error || this.refreshNeeded) && (await this.flush()))
      return true;
    if (
      !window.confirm(
        "Chưa lưu được ghi chú. Rời đi và bỏ thay đổi trên máy này?",
      )
    )
      return false;
    clearTimeout(this.timer);
    this.slot.save();
    return true;
  };
  action = async (intent: "trash" | "copy") => {
    if (this.running || this.pending || this.value.recovery) return;
    this.pending = {
      intent,
      requestId: crypto.randomUUID(),
      draft: this.value.draft,
    };
    this.publish({ locked: true, dirty: true, latest: undefined });
    return this.flush();
  };
  get saved() {
    return this.base;
  }
  flush = (): Promise<boolean> => {
    clearTimeout(this.timer);
    if (this.running) return this.running;
    if (this.value.latest || this.value.recovery) return Promise.resolve(false);
    if (!this.value.dirty && !this.refreshNeeded) return Promise.resolve(true);
    this.running = this.drain().finally(() => {
      this.running = undefined;
      this.publish({ saving: false });
    });
    return this.running;
  };
  private async drain() {
    this.publish({ saving: true, error: "" });
    try {
      while (this.value.dirty || this.refreshNeeded) {
        if (this.value.dirty) {
          clearTimeout(this.timer);
          const request = (this.pending ??= {
            intent: "edit",
            requestId: crypto.randomUUID(),
            draft: this.value.draft,
          });
          this.checkpoint({});
          this.base = await send(this.base.id, this.version, request);
          this.version = this.base.version;
          this.pending = undefined;
          if (this.value.draft !== request.draft) continue;
          // Don't rewrite tag whitespace or a trailing comma under the caret.
          const draft = { ...request.draft, title: this.base.title };
          this.checkpoint({ dirty: false, draft });
          this.refreshNeeded = true;
        }
        await this.refresh();
        this.refreshNeeded = false;
      }
      return true;
    } catch (e) {
      // A transport failure might have committed. Replay exactly that operation
      // before applying any newer text with the returned version.
      const rejected =
        this.pending &&
        e instanceof ApiError &&
        [400, 404, 409, 413, 422].includes(e.status);
      const copy = this.pending?.intent === "copy";
      if (rejected) this.pending = undefined;
      // A replayed copy can conflict on the *copy*, not the editor's note.
      // Never make another ID the target of the overwrite button.
      const server =
        e instanceof ApiError && e.code === "conflict"
          ? (e.extra.latest as Note | undefined)
          : undefined;
      const latest =
        server?.id === this.base.id
          ? server
          : copy && rejected
            ? this.base
            : undefined;
      const error =
        !this.value.dirty && this.refreshNeeded
          ? "Đã lưu nhưng chưa tải lại được danh sách. " + message(e)
          : message(e);
      const locked = !!this.pending && this.pending.intent !== "edit";
      if (latest) clearTimeout(this.timer);
      if (this.value.dirty) this.checkpoint({ error, latest, locked });
      else this.publish({ error });
      return false;
    }
  }
}
