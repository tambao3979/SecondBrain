import { DateTime } from "luxon";
import { ZONE } from "./model";

export type QuickPreview = {
  text: string;
  kind: "note" | "event" | "task";
  title: string;
  date: string | null;
  startTime: string | null;
  endTime: string | null;
  starts_at: string | null;
  ends_at: string | null;
  due_at: string | null;
  duration_min: number | null;
  missing: ("title" | "date" | "start" | "end" | "due" | "duration")[];
  warnings: string[];
};

const dayPattern =
  /(?:^|\s)(?:(?:sáng|trưa|chiều|tối)\s+)?(hôm nay|ngày mai|mai|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)$/iu;
const clockPattern =
  /(?:^|\s)(\d{1,2}(?:h(?:\d{2})?|:\d{2}))(?:\s*[-–—]\s*(\d{1,2}(?:h(?:\d{2})?|:\d{2})))?$/iu;

/** Only parse an anchored suffix. Never use the host's current date or timezone. */
export function parseQuickInput(
  text: string,
  now: string | Date | DateTime,
  timezone = ZONE,
): QuickPreview {
  const result: QuickPreview = {
    text,
    kind: "note",
    title: text,
    date: null,
    startTime: null,
    endTime: null,
    starts_at: null,
    ends_at: null,
    due_at: null,
    duration_min: null,
    missing: [],
    warnings: [],
  };
  const input = text.normalize("NFC").trim().replace(/\s+/gu, " ");
  if (input.length > 350) return result;
  const task = /^(?:(.*?)\s+)?hạn(?:\s+(.*))?$/iu.exec(input);
  const suffix = task ? (task[2] ?? "") : input;
  const clock = clockPattern.exec(suffix);
  const beforeClock = clock ? suffix.slice(0, clock.index) : suffix;
  const day = dayPattern.exec(beforeClock);
  const rest = day ? beforeClock.slice(0, day.index) : beforeClock;
  if (task) {
    if (rest || clock?.[2]) return result;
    const name = task[1] ?? "";
    const length = /(?:^|\s)(\d{1,5})\s*(?:p|phút)$/iu.exec(name);
    result.kind = "task";
    result.title = length ? name.slice(0, length.index) : name;
    result.duration_min = length ? Number(length[1]) : 30;
    if (
      result.duration_min < 15 ||
      result.duration_min > 480 ||
      result.duration_min % 15
    ) {
      result.missing.push("duration");
      result.warnings.push(
        "Chọn thời lượng từ 15 đến 480 phút, theo bước 15 phút.",
      );
    }
  } else {
    if (!day && !clock) return result;
    result.kind = "event";
    result.title = rest;
  }
  if (!result.title) result.missing.push("title");
  const dateText = day?.[1].toLowerCase();
  if (dateText?.includes("/")) {
    const [d, m, y] = dateText.split("/");
    if (y?.length === 4 && Number(y) > 0) {
      result.date = DateTime.fromObject(
        { year: +y, month: +m, day: +d },
        { zone: timezone },
      ).toISODate();
      if (!result.date) result.warnings.push(`Ngày ${dateText} không hợp lệ.`);
    } else result.warnings.push("Cần ngày có đủ năm gồm 4 chữ số.");
  } else if (dateText) {
    const today =
      typeof now === "string"
        ? DateTime.fromISO(now, { zone: timezone })
        : now instanceof Date
          ? DateTime.fromJSDate(now, { zone: timezone })
          : now.setZone(timezone);
    result.date = today
      .plus({ days: dateText === "hôm nay" ? 0 : 1 })
      .toISODate();
  }
  if (!result.date) result.missing.push("date");
  for (const [key, token] of [
    ["startTime", clock?.[1]],
    ["endTime", clock?.[2]],
  ] as const) {
    if (!token) continue;
    const [hours, minutes] = token.split(/[h:]/i).map(Number);
    if (hours > 23 || minutes > 59) {
      result.warnings.push(`Giờ ${token} không hợp lệ.`);
      continue;
    }
    result[key] =
      `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
  }
  const start =
    result.date && result.startTime
      ? DateTime.fromISO(`${result.date}T${result.startTime}`, {
          zone: timezone,
        })
      : null;
  if (task) {
    result.due_at = start?.toUTC().toISO() ?? null;
    if (!result.startTime) result.missing.push("due");
  } else {
    const end =
      result.date && result.endTime
        ? DateTime.fromISO(`${result.date}T${result.endTime}`, {
            zone: timezone,
          })
        : null;
    if (!result.startTime) result.missing.push("start");
    if (!result.endTime) result.missing.push("end");
    result.starts_at = start?.toUTC().toISO() ?? null;
    result.ends_at = end?.toUTC().toISO() ?? null;
    if (start && end) {
      if (end <= start) {
        result.warnings.push(
          "Giờ kết thúc phải sau giờ bắt đầu. Nếu qua đêm, chọn ngày kết thúc.",
        );
        result.missing.push("end");
      } else result.duration_min = end.diff(start, "minutes").minutes;
    }
  }
  return result;
}
