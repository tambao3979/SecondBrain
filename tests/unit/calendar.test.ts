import { describe, expect, it } from "vitest";
import { parseQuickInput } from "@/domain/quick-input";
import { ZONE } from "@/domain/model";

const now = "2027-03-15T01:10:00Z";

describe("Vietnamese quick input", () => {
  it("reads a meeting tomorrow in Vietnam even when host date differs", () => {
    expect(parseQuickInput("Họp với An mai 9h-10h", now, ZONE)).toMatchObject({
      kind: "event",
      title: "Họp với An",
      starts_at: "2027-03-16T02:00:00.000Z",
      ends_at: "2027-03-16T03:00:00.000Z",
      duration_min: 60,
      missing: [],
    });
    expect(
      parseQuickInput("Gọi Lan 17/03/2027 14:30-15:00", now),
    ).toMatchObject({
      kind: "event",
      title: "Gọi Lan",
      starts_at: "2027-03-17T07:30:00.000Z",
      ends_at: "2027-03-17T08:00:00.000Z",
      duration_min: 30,
    });
  });

  it("recognizes deadlines before events without reserving time", () => {
    expect(parseQuickInput("Viết báo cáo 45p hạn mai 16h", now)).toMatchObject({
      kind: "task",
      title: "Viết báo cáo",
      duration_min: 45,
      due_at: "2027-03-16T09:00:00.000Z",
      starts_at: null,
      ends_at: null,
      missing: [],
    });
    expect(parseQuickInput("Sửa ảnh hạn hôm nay", now)).toMatchObject({
      kind: "task",
      date: "2027-03-15",
      due_at: null,
      missing: ["due"],
    });
    expect(
      parseQuickInput("Sửa ảnh 17p hạn hôm nay 11h", now).missing,
    ).toContain("duration");
  });

  it("does not invent missing hours, dates or years", () => {
    expect(parseQuickInput("Họp chiều mai", now)).toMatchObject({
      kind: "event",
      date: "2027-03-16",
      title: "Họp",
      missing: ["start", "end"],
      starts_at: null,
      ends_at: null,
    });
    for (const day of ["31/02/2027", "17/03", "29/02/2027", "01/01/28"]) {
      const result = parseQuickInput(`Họp ${day} 9h-10h`, now);
      expect(result).toMatchObject({
        date: null,
        starts_at: null,
        ends_at: null,
        missing: ["date"],
      });
      expect(result.warnings[0]).toBeTruthy();
    }
    expect(parseQuickInput("Họp 16h", now)).toMatchObject({
      missing: ["date", "end"],
      starts_at: null,
    });
    expect(parseQuickInput("Họp mai 24h-25h", now)).toMatchObject({
      starts_at: null,
      ends_at: null,
      missing: ["start", "end"],
    });
    expect(parseQuickInput("Họp mai 23h-01h", now).missing).toContain("end");
  });

  it("preserves an unknown phrase verbatim as a note", () => {
    for (const text of [
      "Ý tưởng cải tiến trang chủ",
      "  Ghi lại\n  ý tưởng  ",
      "Cuộc gọi tuần tới lúc mười giờ",
    ]) {
      expect(parseQuickInput(text, now)).toMatchObject({
        text,
        kind: "note",
        title: text,
      });
    }
  });

  it.each([
    ["2027-01-31T16:59:59Z", "mai", "2027-02-01"],
    ["2027-12-31T16:59:59Z", "ngày mai", "2028-01-01"],
    ["2027-12-31T17:00:00Z", "hôm nay", "2028-01-01"],
    ["2028-02-28T17:00:00Z", "mai", "2028-03-01"],
    [now, "29/02/2028", "2028-02-29"],
  ])("resolves local day %s %s", (clock, phrase, expected) => {
    expect(parseQuickInput(`Đọc ${phrase} 0h15 – 1h`, clock)).toMatchObject({
      date: expected,
      startTime: "00:15",
      endTime: "01:00",
      duration_min: 45,
    });
  });

  it("honors a supplied zone and em dash", () => {
    expect(
      parseQuickInput("Đọc hôm nay 23h30—23:59", now, "America/New_York"),
    ).toMatchObject({
      date: "2027-03-14",
      duration_min: 29,
      starts_at: "2027-03-15T03:30:00.000Z",
    });
  });
});
