import { test, expect, type Page } from "@playwright/test";
import sharp from "sharp";
import type { Workspace } from "../../src/domain/model";
async function signIn(page: Page, who = "An") {
  await page.goto("/");
  await page.getByRole("button", { name: "Mở không gian của " + who }).click();
  await expect(
    page.getByRole("heading", { name: "Chào buổi sáng, " + who + "!" }),
  ).toBeVisible();
}
const snap = async (page: Page): Promise<Workspace> =>
  await (await page.request.get("/api/workspace")).json();
const btn = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const fit = async (page: Page) =>
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <= innerWidth &&
        Array.from(document.querySelectorAll("dialog")).every(
          (d) => d.scrollWidth <= innerWidth,
        ),
    ),
  ).toBe(true);
async function appointment(p: Page, name: string, start: string, end: string) {
  await p.locator(".shortcuts").getByText("Tạo sự kiện").click();
  await p.getByTestId("action-title").fill(name);
  await p.getByTestId("action-start").fill("2027-03-15T" + start);
  await p.getByTestId("action-end").fill("2027-03-15T" + end);
  await p.getByTestId("action-save").click();
}
test("K07, K10: Sao Mai from evidence and draft to two atomic schedule approvals", async ({
  page: p,
}) => {
  await signIn(p);
  await fit(p);
  await appointment(p, "Họp nhóm", "09:00", "10:00");
  await expect(p.getByRole("dialog")).toHaveCount(0);
  await btn(p, "Cài đặt").click();
  await p.getByLabel("Bật phân tích ảnh").check();
  await btn(p, "Lưu cài đặt").click();
  await expect(p.getByText("Đã lưu cài đặt.")).toBeVisible();
  await p.getByRole("navigation").getByText("Hôm nay").click();
  await btn(p, "Thêm ảnh").click();
  await p
    .getByLabel("Chọn ảnh", { exact: true })
    .setInputFiles("tests/fixtures/images/01.png");
  await btn(p, "Lưu ảnh").click();
  await btn(p, "Phân tích ảnh").click();
  await expect(p.getByLabel("Chọn việc: Chuẩn bị slide")).not.toBeChecked();
  expect((await snap(p)).tasks).toEqual([]);
  expect(
    (await (await p.request.get("/api/search?q=mau%20mau%20xanh")).json())
      .total,
  ).toBe(0);
  await p.reload();
  await p.getByRole("navigation").getByText("Hộp thư").click();
  await p.getByTestId("note-attachment").click();
  await p.getByLabel("Chọn việc: Chuẩn bị slide").check();
  await p.getByLabel("Chọn sự kiện: Họp demo").check();
  await p.getByLabel("Tên sự kiện").fill("Thay đổi chưa xác nhận");
  p.once("dialog", (dialog) => dialog.accept());
  await btn(p, "Đóng").click();
  await expect(p.getByRole("dialog")).toHaveCount(0);
  expect(await snap(p)).toMatchObject({
    tasks: [],
    entries: [{ title: "Họp nhóm" }],
    runs: [{ status: "draft" }],
  });
  await p.getByTestId("note-attachment").click();
  await expect(p.getByLabel("Tên sự kiện")).toHaveValue("Họp demo");
  await p.getByLabel("Chọn việc: Chuẩn bị slide").check();
  await p.getByLabel("Chọn sự kiện: Họp demo").check();
  const other = await p.context().newPage();
  await other.goto("/");
  await other.getByRole("navigation").getByText("Hộp thư").click();
  await other.getByTestId("note-attachment").click();
  await other.getByLabel("Chọn việc: Chuẩn bị slide").check();
  await other.getByLabel("Chọn sự kiện: Họp demo").check();
  const posted = p.waitForRequest((r) => r.url().endsWith("/confirm"));
  await p.route(
    "**/api/analysis/*/confirm",
    async (route) => {
      await route.fetch();
      await route.abort();
    },
    { times: 1 },
  );
  await btn(p, "Xác nhận").click();
  const first = await posted;
  await expect.poll(async () => (await snap(p)).tasks.length).toBe(1);
  await expect(p.getByText(/Ảnh đã được duyệt/)).toBeVisible();
  await btn(other, "Xác nhận").click();
  await expect(
    other.getByRole("status").filter({ hasText: "Đã lưu vào ghi chú" }),
  ).toBeVisible();
  await other.close();
  const replay = await p.request.post(first.url(), {
    data: first.postDataJSON(),
  });
  expect(replay.ok()).toBe(true);
  expect((await replay.json()).taskIds).toEqual(
    (await snap(p)).tasks.map((t) => t.id),
  );
  await p.reload();
  const approved = await snap(p);
  expect(approved.notes).toHaveLength(1);
  expect(approved.tasks[0].due_at).toBe("2027-03-15T05:00:00.000Z");
  expect(approved.entries.map((e) => e.title)).toEqual([
    "Họp nhóm",
    "Họp demo",
  ]);
  await btn(p, "Xếp lịch hôm nay").click();
  await p.getByTestId("planner-preview").click();
  await expect(p.getByTestId("planner-result")).toContainText("10:00–11:00");
  expect((await snap(p)).entries).toHaveLength(2);
  await p.getByTestId("planner-apply").click();
  await expect(p.getByRole("dialog")).toHaveCount(0);
  await appointment(p, "Cuộc gọi", "10:00", "10:30");
  await btn(p, "Thử xếp lại").click();
  await p.getByTestId("planner-preview").click();
  await expect(p.getByTestId("planner-result")).toContainText("10:30–11:30");
  expect((await snap(p)).entries.map((e) => e.title)).toEqual([
    "Họp nhóm",
    "Chuẩn bị slide",
    "Họp demo",
  ]);
  await p.getByTestId("planner-apply").click();
  await expect(p.getByRole("dialog")).toHaveCount(0);
  const final = await snap(p);
  expect(final.entries.map((e) => e.title)).toEqual([
    "Họp nhóm",
    "Cuộc gọi",
    "Chuẩn bị slide",
    "Họp demo",
  ]);
  expect(final.entries[2].starts_at).toBe("2027-03-15T03:30:00.000Z");
  await p.keyboard.press("Control+k");
  await expect(p.getByLabel("Tìm ghi chú")).toBeFocused();
  await p.keyboard.type("mau mau xanh");
  await p.getByTestId("note-card").click();
  await expect(
    p.getByRole("dialog").getByTestId("note-attachment"),
  ).toBeVisible();
  await expect(btn(p, "Chuẩn bị slide")).toBeVisible();
  await btn(p, "Họp demo").click();
  await p.getByTestId("open-source").click();
  await expect(p.getByTestId("note-body")).toHaveValue(/mẫu màu xanh/);
  const deepLink = p.url();
  await p.reload();
  await expect(p.getByTestId("note-body")).toHaveValue(/mẫu màu xanh/);
  await btn(p, "Đưa vào kho").click();
  await expect(p.getByTestId("note-status")).toContainText("Đã lưu");
  expect(p.url()).toBe(deepLink);
});
test("K01–K04: capture, offline retry, two tabs keep their versions, trash and restore, sign out", async ({
  page: p,
  context,
}) => {
  await signIn(p, "Bình");
  await btn(p, "Ghi nhanh").click();
  await p.getByTestId("capture-body").fill("Dự án Sao Mai");
  await p.keyboard.press("Control+Enter");
  await expect(p.getByRole("dialog")).toHaveCount(0);
  await p.reload();
  const note = (await snap(p)).notes.find((n) => n.title === "Dự án Sao Mai")!;
  await p.getByText("Dự án Sao Mai", { exact: true }).click();
  await context.setOffline(true);
  await p.getByTestId("note-body").fill("Quyết định dùng mẫu màu xanh");
  await expect(p.getByTestId("note-retry")).toBeVisible();
  await context.setOffline(false);
  await p.getByTestId("note-retry").click();
  await expect(p.getByTestId("note-status")).toContainText("Đã lưu");
  for (const term of ["du an", "quyet dinh", "mau mau xanh"]) {
    expect(
      (
        await (
          await p.request.get("/api/search", { params: { q: term } })
        ).json()
      ).items,
    ).toMatchObject([{ id: note.id }]);
  }
  // A committed edit can outlive its failed list refresh. Retry just the read.
  await p.route("**/api/workspace", (route) => route.abort(), { times: 1 });
  await p.getByTestId("note-body").fill("Đã lưu, chờ tải lại danh sách");
  await expect(p.getByRole("dialog").getByRole("alert")).toContainText(
    "Đã lưu nhưng chưa tải lại",
  );
  const persisted = (await snap(p)).notes.find((n) => n.id === note.id)!;
  expect(persisted.body_md).toBe("Đã lưu, chờ tải lại danh sách");
  await p.getByTestId("note-retry").click();
  await expect(p.getByTestId("note-retry")).toHaveCount(0);
  await expect(p.getByTestId("note-status")).toContainText("Đã lưu");
  expect((await snap(p)).notes.find((n) => n.id === note.id)).toEqual(
    persisted,
  );
  const tab = await context.newPage();
  await tab.goto("/");
  await tab.getByText("Dự án Sao Mai", { exact: true }).click();
  await p.getByTestId("note-body").fill("Máy A");
  await expect(p.getByTestId("note-status")).toContainText("Đã lưu");
  await tab.getByTestId("note-body").fill("Máy B");
  await expect(tab.getByTestId("note-conflict")).toContainText("Máy A");
  await expect(tab.getByTestId("note-body")).toHaveValue("Máy B");
  await tab.getByTestId("note-reload").click();
  await expect(tab.getByTestId("note-body")).toHaveValue("Máy A");
  await tab.close();
  p.once("dialog", (dialog) => dialog.accept());
  await p.getByTestId("note-trash").click();
  await expect(p.getByRole("dialog")).toHaveCount(0);
  await btn(p, "Thùng rác").click();
  await btn(p, "Khôi phục").click();
  await expect(p.getByText("Thùng rác đang trống.")).toBeVisible();
  await btn(p, "Tài khoản").click();
  await btn(p, "Đăng xuất").click();
  await expect(p.getByText("Mở không gian của An")).toBeVisible();
  expect((await p.request.get("/api/notes/" + note.id)).status()).toBe(401);
  await signIn(p);
  expect(
    (
      await p.request.post("/api/notes", {
        headers: { "X-Workspace": crypto.randomUUID() },
        data: { requestId: crypto.randomUUID(), body_md: "Tab cũ" },
      })
    ).status(),
  ).toBe(401);
  expect(
    (
      await p.request.post("/api/logout", {
        headers: { "X-Workspace": crypto.randomUUID() },
        data: {},
      })
    ).status(),
  ).toBe(401);
  expect((await snap(p)).email).toBe("an@example.test");
  expect((await p.request.get("/api/notes/" + note.id)).status()).toBe(404);
  expect(
    (
      await p.request.patch("/api/notes/" + note.id, {
        data: { requestId: crypto.randomUUID(), title: "sửa", version: 1 },
      })
    ).status(),
  ).toBe(404);
});
test("month dashboard summarizes the month, navigates months, and opens a selected day", async ({ page: p }) => {
  await p.setViewportSize({ width: 360, height: 800 });
  await signIn(p, "An");
  await p.getByRole("navigation").getByText("Lịch", { exact: true }).click();
  await expect(p.getByRole("region", { name: "Dashboard lịch tháng" })).toBeVisible();
  await expect(p.getByText("Sự kiện tháng này")).toBeVisible();
  await expect(p.getByText("Việc đang mở")).toBeVisible();
  await expect(p.getByText(/quá hạn · .*chưa xếp/)).toBeVisible();
  await expect(p.getByRole("grid", { name: "Lịch tháng 03/2027" })).toBeVisible();
  await expect(p.getByRole("gridcell")).toHaveCount(36);
  await fit(p);
  await p.screenshot({ path: "test-results/month-dashboard-mobile.png" });
  await btn(p, "Tháng sau").click();
  await expect(p.getByRole("grid", { name: "Lịch tháng 04/2027" })).toBeVisible();
  await btn(p, "Tháng này").click();
  await p.getByRole("gridcell", { name: /15\/03\/2027/ }).click();
  await expect(p.getByLabel("Xem ngày")).toHaveValue("2027-03-15");
  await expect(p.getByText("Thứ 2 · 15/03")).toBeVisible();
  await fit(p);
});

 test("360 px: day/week render 00:15 once in Vietnam and quick entry remains editable", async ({
  page: p,
}) => {
  await p.setViewportSize({ width: 360, height: 800 });
  await signIn(p, "Bình");
  await fit(p);
  await btn(p, "Nhập nhanh").click();
  await p.getByTestId("quick-text").fill("Họp với An mai 9h-10h");
  await expect(p.getByTestId("action-start")).toHaveValue("2027-03-16T09:00");
  await fit(p);
  await p.getByTestId("action-start").fill("2027-03-16T00:15");
  await p.getByTestId("action-end").fill("2027-03-16T00:45");
  await p.getByTestId("action-save").click();
  await expect(p.getByRole("dialog")).toHaveCount(0);
  await p.getByRole("navigation").getByText("Lịch", { exact: true }).click();
  await btn(p, "Ngày").click();
  await btn(p, "Ngày sau").click();
  await expect(p.getByText("00:15–00:45")).toHaveCount(1);
  await fit(p);
  await btn(p, "Tuần").click();
  await expect(p.getByText("00:15–00:45")).toHaveCount(1);
  await fit(p);
  for (const label of ["Hộp thư", "Kho kiến thức", "Hôm nay"]) {
    await p.getByRole("navigation").getByText(label).click();
    await fit(p);
  }
  await btn(p, "Thêm mới").click();
  await p.locator(".addPopup").getByText("Ghi nhanh").click();
  await expect(p.getByTestId("capture-body")).toBeFocused();
  await fit(p);
  await p.keyboard.press("Escape");
  await expect(p.getByRole("dialog")).toHaveCount(0);
});

test("K01, K09, K11: clipboard, private image near 5 MB, restore and permanent deletion with AI off", async ({
  page: p,
}) => {
  await p.setViewportSize({ width: 360, height: 800 });
  await signIn(p, "Bình");
  const before = await snap(p);
  // Leave room for PNG row filters and chunk headers in the 5 MiB payload.
  const width = 1361;
  const buffer = await sharp({
    create: { width, height: 1280, channels: 3, background: "teal" },
  })
    .png({ compressionLevel: 0 })
    .toBuffer();
  const limit = 5 * 1024 * 1024;
  expect(buffer.length).toBeGreaterThan(limit - 16384);
  expect(buffer.length).toBeLessThanOrEqual(limit);
  await p.evaluate(async () => {
    const data = new DataTransfer();
    const canvas = new OffscreenCanvas(64, 64);
    canvas.getContext("2d")!.fillRect(0, 0, 64, 64);
    const png = await canvas.convertToBlob();
    data.items.add(new File([png], "clipboard.png", { type: "image/png" }));
    document.body.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true }),
    );
  });
  await expect(btn(p, "Lưu ảnh")).toBeEnabled();
  await expect(p.getByAltText("Xem trước ảnh đã chọn")).toHaveJSProperty(
    "naturalWidth",
    64,
  );
  await btn(p, "Hủy").click();
  expect((await snap(p)).attachments).toEqual(before.attachments);
  await btn(p, "Thêm ảnh").click();
  const picker = p.getByLabel("Chọn ảnh", { exact: true });
  const file = { name: "bang.png", mimeType: "image/png", buffer };
  await picker.setInputFiles({ ...file, buffer: Buffer.alloc(limit + 1) });
  await expect(p.getByRole("dialog").getByRole("alert")).toContainText("5 MB");
  await picker.setInputFiles(file);
  await btn(p, "Lưu ảnh").click();
  await expect(p.getByText(/Phân tích ảnh đang tắt/)).toBeVisible();
  await fit(p);
  const after = await snap(p);
  expect(after.runs).toEqual(before.runs);
  const item = after.attachments.find(
    (a) => !before.attachments.some((b) => b.id === a.id),
  )!;
  const url = "/api/attachments/" + item.id;
  await p.reload();
  await p.getByRole("navigation").getByText("Hộp thư").click();
  await p.getByTestId("note-attachment").first().click();
  await expect(
    p.getByRole("img", { name: "Ảnh của Ảnh mới" }),
  ).toHaveJSProperty("naturalWidth", width);
  await btn(p, "Mở ghi chú · Ảnh mới").click();
  await p.getByTestId("note-title").fill("Bảng thử khôi phục");
  await expect(p.getByTestId("note-status")).toContainText("Đã lưu");
  const trash = async () => {
    p.once("dialog", (d) => d.accept());
    await p.getByTestId("note-trash").click();
    await expect(p.getByRole("dialog")).toHaveCount(0);
    expect((await p.request.get(url)).status()).toBe(404);
    await btn(p, "Tài khoản").click();
    await btn(p, "Thùng rác").click();
  };
  await trash();
  await btn(p, "Khôi phục").click();
  await expect(p.getByText("Thùng rác đang trống.")).toBeVisible();
  const restored = await p.request.get(url);
  expect(restored.status()).toBe(200);
  expect((await sharp(await restored.body()).metadata()).width).toBe(width);
  await p.getByRole("navigation").getByText("Hộp thư").click();
  await p
    .getByTestId("note-card")
    .filter({ hasText: "Bảng thử khôi phục" })
    .click();
  await trash();
  p.once("dialog", (d) => d.accept());
  await btn(p, "Xóa hẳn").click();
  await expect(p.getByText("Thùng rác đang trống.")).toBeVisible();
  expect((await p.request.get(url)).status()).toBe(404);
  expect((await snap(p)).attachments).toEqual(before.attachments);
});

test("K05, K08: turn selected text into a task, respect a manual lock and keep the source when unscheduling", async ({
  page: p,
}) => {
  await signIn(p, "Bình");
  const before = await snap(p);
  const title = "Rà soát tài liệu";
  await btn(p, "Ghi nhanh").click();
  await p.getByTestId("capture-body").fill(title);
  await p.getByTestId("capture-save").click();
  await p.getByText(title, { exact: true }).click();
  await p.getByTestId("note-title").fill("Tài liệu họp tuần");
  await p.getByTestId("note-body").selectText();
  await p.getByRole("dialog").getByRole("button", { name: "Tạo việc" }).click();
  await expect(p.getByTestId("action-title")).toHaveValue(title);
  await p.getByTestId("action-duration").fill("60");
  await p.getByTestId("action-due").fill("2027-03-15T12:00");
  await p.getByTestId("action-save").click();
  await expect(p.getByRole("dialog")).toHaveCount(0);
  expect((await snap(p)).entries).toEqual(before.entries);
  await p.locator(".taskText").filter({ hasText: title }).click();
  await p.getByTestId("block-start").fill("2027-03-15T09:00");
  await p.getByTestId("block-save").click();
  await expect(p.getByRole("dialog")).toHaveCount(0);
  const locked = await snap(p);
  expect(locked.entries.find((e) => e.title === title)?.locked).toBe(true);
  await appointment(p, "Hẹn trùng giờ", "09:45", "10:15");
  await expect(p.getByRole("dialog").getByRole("alert")).toContainText(title);
  await btn(p, "Thử xếp lại").click();
  await p.getByTestId("planner-preview").click();
  await expect(p.getByTestId("planner-result")).toContainText("đã khóa");
  await expect(p.getByTestId("planner-apply")).toBeDisabled();
  await p.getByTestId("planner-cancel").click();
  expect((await snap(p)).entries).toEqual(locked.entries);
  await appointment(p, "Hẹn sát giờ", "10:00", "10:30");
  await expect(p.getByRole("dialog")).toHaveCount(0);
  await p.locator(".meeting").filter({ hasText: title }).click();
  p.once("dialog", (d) => d.accept());
  await btn(p, "Gỡ giờ làm").click();
  await expect(p.getByRole("dialog")).toHaveCount(0);
  const after = await snap(p);
  expect(
    after.entries.filter((e) => !before.entries.some((b) => b.id === e.id)),
  ).toMatchObject([{ title: "Hẹn sát giờ" }]);
  await p.locator(".taskText").filter({ hasText: title }).click();
  await p.getByTestId("open-source").click();
  await expect(p.getByTestId("note-title")).toHaveValue("Tài liệu họp tuần");
});
