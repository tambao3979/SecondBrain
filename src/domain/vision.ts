import { DateTime } from "luxon";
import { z } from "zod";
import { ZONE } from "./model";

export const maxBytes = 5 * 1024 * 1024;
export const formats = ["image/jpeg", "image/png", "image/webp"];
export const uploadLimit =
  "Chọn một ảnh JPEG, PNG hoặc WebP tối đa 5 MB và 24 triệu điểm ảnh.";

const title = z.string().trim().min(1).max(250);
const evidence = z.string().trim().min(1).max(1500);
const local = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/)
  .nullable();
const task = z.strictObject({
  title,
  durationMin: z.number().int().positive().max(10080).nullable(),
  dueLocal: local,
  evidence,
});
const event = z.strictObject({
  title,
  startLocal: local,
  endLocal: local,
  evidence,
});
export const visionShape = z.strictObject({
  title,
  description: z.string().max(3000),
  text: z.string().max(20000),
  summary: z.string().max(4000),
  tags: z.array(z.string().trim().min(1).max(40)).max(20),
  decisions: z.array(evidence).max(30),
  tasks: z.array(task).max(30),
  events: z.array(event).max(30),
  uncertainties: z.array(evidence).max(30),
});
export type Draft = z.infer<typeof visionShape>;
export function absolute(local: string | null) {
  if (!local) return null;
  const at = DateTime.fromISO(local, { zone: ZONE });
  return at.isValid && at.toFormat("yyyy-MM-dd'T'HH:mm") === local
    ? at.toUTC().toISO()
    : null;
}
export function needsZoneCheck(draft: Draft) {
  return /\b(UTC|GMT|[CEPM][SD]T|JST|KST|ICT|CET|CEST|BST|IST|[A-Z][a-z]+\/[A-Z][a-z_]+)\b|múi giờ|giờ (?:Mỹ|Anh|Nhật|Hàn|Trung|Singapore)|[+-]\d{2}:?\d{2}/iu.test(
    [
      draft.text,
      ...draft.uncertainties,
      ...draft.events.map((e) => e.evidence),
      ...draft.tasks.map((t) => t.evidence),
    ].join(" "),
  );
}
export const visionResult = visionShape.refine((d) => {
  const norm = (s: string) => s.normalize().replace(/\s+/g, " ").toLowerCase();
  const text = norm(d.text);
  if (!text.trim() && (d.decisions.length || d.events.length || d.tasks.length))
    return false;
  if ([...d.tasks, ...d.events].some((x) => !text.includes(norm(x.evidence))))
    return false;
  if (d.tasks.some((t) => t.dueLocal && !absolute(t.dueLocal))) return false;
  if (
    d.events.some(
      (e) =>
        (e.startLocal && !absolute(e.startLocal)) ||
        (e.endLocal && !absolute(e.endLocal)) ||
        (e.startLocal && e.endLocal && e.startLocal >= e.endLocal),
    )
  )
    return false;
  return !JSON.stringify(d).includes("\\u0000");
});

// Selection travels separately: users can deselect the transcription while
// keeping a task; its source remains the evidence from the original draft.
export type Picked = {
  title: boolean;
  description: boolean;
  text: boolean;
  summary: boolean;
  tags: boolean[];
  decisions: boolean[];
  tasks: boolean[];
  events: boolean[];
};
export type Confirmation = {
  noteVersion: number;
  edited: Draft;
  selected: Picked;
  zoneChecked: boolean;
};
export type Applied = { noteId: string; taskIds: string[]; eventIds: string[] };
export function reviewProblem(
  { edited: d, selected: s, zoneChecked }: Confirmation,
  original: Draft,
) {
  if (
    !s.title &&
    !s.text &&
    !s.description &&
    !s.summary &&
    ![...s.tasks, ...s.events, ...s.tags, ...s.decisions].some(Boolean)
  )
    return "Chọn ít nhất một mục cần lưu.";
  for (const field of ["title", "text", "description", "summary"] as const)
    if (s[field] && !d[field].trim())
      return "Điền nội dung còn thiếu hoặc bỏ chọn mục trống.";
  for (const field of ["tags", "decisions", "events", "tasks"] as const) {
    if (
      d[field].length !== original[field].length ||
      s[field].length !== original[field].length
    )
      return "Danh sách không khớp bản nháp.";
  }
  for (const [i, t] of d.tasks.entries())
    if (s.tasks[i]) {
      if (
        !t.durationMin ||
        t.durationMin % 15 ||
        t.durationMin > 480 ||
        t.durationMin < 15
      )
        return t.title + ": nhập từ 15 đến 480 phút, theo bước 15 phút.";
      if (t.dueLocal && !absolute(t.dueLocal))
        return t.title + ": hạn không hợp lệ.";
    }
  for (const [i, e] of d.events.entries())
    if (s.events[i]) {
      if (
        !e.startLocal ||
        !e.endLocal ||
        !absolute(e.startLocal) ||
        !absolute(e.endLocal) ||
        e.startLocal >= e.endLocal
      )
        return e.title + ": cần đủ ngày giờ và kết thúc sau lúc bắt đầu.";
    }
  if (
    !zoneChecked &&
    needsZoneCheck(original) &&
    (s.events.some(Boolean) ||
      s.tasks.some((on, i) => on && d.tasks[i].dueLocal))
  )
    return "Hãy kiểm tra và xác nhận chuyển đổi múi giờ.";
}
