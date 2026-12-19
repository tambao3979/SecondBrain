export const ZONE = "Asia/Ho_Chi_Minh";
export type WorkHours = [string, string][][]; // Monday index 0, Sunday 6
export type Profile = {
  version: number;
  work_hours: WorkHours;
  reminder_min: number;
  ai_enabled: boolean;
  timezone: string;
};
export type Row = {
  id: string;
  version: number;
  created_at: string;
  updated_at: string;
};
export type Note = Row & {
  title: string;
  body_md: string;
  source_url: string;
  tags: string[];
  state: "inbox" | "library";
  pinned: boolean;
  deleted_at: string | null;
};
export type Link = { from_note_id: string; to_note_id: string };
export type Task = Row & {
  title: string;
  note_id: string | null;
  duration_min: number;
  priority: number;
  due_at: string | null;
  status: "open" | "done" | "cancelled";
  completed_at: string | null;
};
export type Entry = Row & {
  kind: "event" | "block";
  title: string;
  starts_at: string;
  ends_at: string;
  task_id: string | null;
  note_id: string | null;
  locked: boolean;
  cancelled_at: string | null;
  dismissed_at: string | null;
};
export type Attachment = Row & {
  note_id: string;
  byte_size: number;
  mime: string;
  sha256: string;
  state: "pending" | "ready" | "deleting";
};
export type Run = Row & {
  attachment_id: string;
  status: "running" | "failed" | "draft" | "applied" | "dismissed";
  result_json: unknown;
  error_code: string | null;
  model: string;
  applied_at: string | null;
};
export type PendingProposal = {
  id: string;
  kind: "event" | "task" | "tags";
  title: string;
  detail: string;
  expiresAt: string;
  noteId: string | null;
  noteTitle: string | null;
  outdated: boolean;
};
export type Workspace = {
  profile: Profile;
  notes: Note[];
  links: Link[];
  tasks: Task[];
  entries: Entry[];
  attachments: Attachment[];
  runs: Run[];
  proposals: PendingProposal[];
  now: string;
  email: string;
  workspaceId: string;
  mode: "off" | "mock" | "live";
  remaining: number;
  demo: boolean;
};
export type Screen =
  "today" | "inbox" | "library" | "calendar" | "trash" | "settings" | "search";
export type Panel =
  | { kind: "batch"; notes: Note[] }
  | { kind: "note"; id: string; match?: string }
  | { kind: "capture"; text?: string }
  | { kind: "upload"; file?: File; noteId?: string }
  | { kind: "image"; id: string }
  | {
      kind: "task" | "event" | "quick";
      id?: string;
      title?: string;
      noteId?: string;
      start?: string;
      text?: string;
    }
  | { kind: "planner"; taskId?: string };
export type UI = {
  data: Workspace;
  open: (panel: Panel | null) => void;
  go: (screen: Screen) => void;
  refresh: () => Promise<void>;
  toast: (message: string) => void;
  guard: (beforeLeave: (() => Promise<boolean>) | null) => void;
};
