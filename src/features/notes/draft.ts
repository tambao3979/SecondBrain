import type { Note } from "@/domain/model";
import { api, ApiError, message } from "@/features/client";

function editable(note: Note) {
  const { title, body_md, pinned, state, source_url, tags } = note;
  return { title, body_md, pinned, state, source_url, tags: tags.join(", ") };
}

type Draft = ReturnType<typeof editable>;
type Snapshot = {
  draft: Draft;
  dirty: boolean;
  saving: boolean;
  error: string;
  latest?: Note;
  locked: boolean;
};

type Intent = "edit" | "trash" | "copy";
function mutation(intent: Intent, note: Note, draft: Draft) {
  const values = { ...draft, tags: draft.tags.split(",") };
  const requestId = crypto.randomUUID();
  return {
    intent,
    draft,
    send: () =>
      intent === "copy"
        ? api<Note>("notes", { ...values, requestId })
        : api<Note>(
            "notes/" + note.id,
            {
              ...values,
              version: note.version,
              requestId,
              ...(intent === "trash" ? { deleted_at: true } : {}),
            },
            "PATCH",
          ),
  };
}

// One editor per dialog. Keep the in-flight snapshot separate from the mutable
// tip of the queue; slow responses must never replace newer keystrokes.
export class NoteDraft {
  private value: Snapshot;
  private listeners = new Set<() => void>();
  private timer?: ReturnType<typeof setTimeout>;
  private pending?: ReturnType<typeof mutation>;
  private running?: Promise<boolean>;
  private special: Intent = "edit";
  private refreshNeeded = false;

  constructor(
    private base: Note,
    private refresh: () => Promise<void>,
  ) {
    this.value = {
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
  change = (fields: Partial<Draft>) => {
    if (this.value.locked) return;
    this.publish({ draft: { ...this.value.draft, ...fields }, dirty: true });
    clearTimeout(this.timer);
    if (!this.value.latest) this.timer = setTimeout(this.flush, 700);
  };
  reload = () => {
    if (!this.value.latest) return;
    this.base = this.value.latest;
    this.publish({
      draft: editable(this.base),
      latest: undefined,
      dirty: false,
      error: "",
    });
    this.refreshNeeded = true;
    void this.flush();
  };
  overwrite = () => {
    if (!this.value.latest) return;
    this.base = this.value.latest;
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
    return true;
  };
  action = async (intent: "trash" | "copy") => {
    if (this.running) return;
    this.special = intent;
    this.pending = undefined;
    this.publish({ locked: true, dirty: true, latest: undefined });
    return this.flush();
  };
  get saved() {
    return this.base;
  }
  flush = (): Promise<boolean> => {
    clearTimeout(this.timer);
    if (this.running) return this.running;
    if (this.value.latest) return Promise.resolve(false);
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
          const request = (this.pending ??= mutation(
            this.special,
            this.base,
            this.value.draft,
          ));
          this.base = await request.send();
          this.pending = undefined;
          if (this.value.draft !== request.draft) continue;
          // Don't rewrite tag whitespace or a trailing comma under the caret.
          const draft = { ...request.draft, title: this.base.title };
          this.publish({ dirty: false, draft });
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
        e.status >= 400 &&
        e.status < 500;
      if (rejected) {
        this.pending = undefined;
        this.special = "edit";
      }
      const latest =
        e instanceof ApiError && e.code === "conflict"
          ? (e.extra.latest as Note)
          : undefined;
      const error =
        !this.value.dirty && this.refreshNeeded
          ? "Đã lưu nhưng chưa tải lại được danh sách. " + message(e)
          : message(e);
      this.publish({ error, latest, locked: this.special !== "edit" });
      return false;
    }
  }
}
