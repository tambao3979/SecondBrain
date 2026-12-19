import type { Note } from "@/domain/model";
import { cleanTags, normalize } from "@/domain/search";

export type NotePatch = Partial<Pick<Note, "state" | "pinned" | "tags">>;
export type BatchChange =
  | { kind: "inbox" | "library" | "pin" | "unpin" }
  | { kind: "add" | "remove"; tag: string };

export function makePatch(note: Note, change: BatchChange): NotePatch {
  switch (change.kind) {
    case "inbox":
    case "library":
      return note.state === change.kind ? {} : { state: change.kind };
    case "pin":
    case "unpin": {
      const pinned = change.kind === "pin";
      return note.pinned === pinned ? {} : { pinned };
    }
    case "add":
    case "remove": {
      // Only clean the input: unrelated stored tags must round-trip verbatim.
      const [tag] = cleanTags([change.tag]);
      if (!tag) return {};
      const key = normalize(tag);
      const matches = (stored: string) => normalize(stored) === key;
      if (!note.tags.some(matches))
        return change.kind === "add" ? { tags: [...note.tags, tag] } : {};
      if (change.kind === "add") return {};
      return { tags: note.tags.filter((stored) => !matches(stored)) };
    }
  }
}
