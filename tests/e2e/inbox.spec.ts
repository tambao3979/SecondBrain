import { expect, test, type Page } from "@playwright/test";
import type { Note, Workspace } from "../../src/domain/model";

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const workspace = async (page: Page): Promise<Workspace> =>
  (await page.request.get("/api/workspace")).json();
async function add(
  page: Page,
  title: string,
  tags: string[] = [],
): Promise<Note> {
  const res = await page.request.post("/api/notes", {
    data: { requestId: crypto.randomUUID(), title, tags },
  });
  expect(res.ok()).toBe(true);
  return res.json();
}
async function fit(page: Page) {
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <= innerWidth &&
        Array.from(document.querySelectorAll("dialog")).every(
          (el) => el.scrollWidth <= el.clientWidth,
        ),
    ),
  ).toBe(true);
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await button(page, "Mở không gian của An").click();
  await expect(page.locator(".shortcuts")).toBeVisible();
});

test("360 px: a lost approval and a failed list read recover with one task and no second decision", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const title = "Rà lại kế hoạch tuần";
  const before = await workspace(page);
  expect(before.tasks.some((t) => t.title === title)).toBe(false);
  await button(page, "1 đề xuất Telegram chờ duyệt").click();
  const queue = page.getByRole("region", { name: "Đề xuất Telegram" });
  await expect(queue).toContainText(title);
  await expect(queue).toContainText("30 phút");
  await fit(page);
  await page.screenshot({ path: info.outputPath("queue-mobile.png") });
  const decisions: unknown[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/proposals/decide"))
      decisions.push(r.postDataJSON());
  });
  await page.route(
    "**/api/proposals/decide",
    async (route) => {
      await route.fetch();
      await route.abort();
    },
    { times: 1 },
  );
  await button(page, "Xác nhận đề xuất: " + title).click();
  await expect(queue.getByRole("alert")).toContainText("Chưa xác minh");
  expect(
    (await workspace(page)).tasks.filter((t) => t.title === title),
  ).toHaveLength(1);
  // The card is gone on the server; the same decision must remain replayable.
  await button(page, "Đồng bộ ngay").click();
  await expect(queue.getByRole("article")).toHaveCount(0);
  await page.route("**/api/workspace", (route) => route.abort(), { times: 1 });
  await queue.getByRole("button", { name: /Thử lại xác nhận/ }).click();
  await expect(queue.getByRole("alert")).toContainText("Đã xử lý");
  await button(page, "Tải lại đề xuất").click();
  await expect(queue).toHaveCount(0);
  expect(decisions).toEqual([decisions[0], decisions[0]]);
  const after = await workspace(page);
  expect(after.proposals).toEqual([]);
  expect(after.tasks.filter((t) => t.title === title)).toMatchObject([
    { duration_min: 30 },
  ]);
});

test("sync brings in external notes, filters reset selection, and a lost batch receipt can be retried and undone", async ({
  page,
}, info) => {
  const key = "Gom tài liệu " + crypto.randomUUID().slice(0, 8);
  await page.getByLabel("Tìm ghi chú").fill(key);
  const first = await add(page, key + " A", ["Giữ lại"]);
  const second = await add(page, key + " B");
  const cards = page.getByTestId("note-card");
  await button(page, "Đồng bộ ngay").click();
  await expect(cards).toHaveCount(2);
  await button(page, "Chọn nhiều").click();
  await page.getByLabel("Chọn " + first.title).check();
  await page.getByLabel("Lọc đặc điểm").selectOption("untagged");
  await expect(cards).toHaveCount(1);
  await expect(cards).toContainText(second.title);
  await expect(button(page, "Xem trước")).toHaveCount(0);
  await page.getByLabel("Lọc đặc điểm").selectOption("");
  await button(page, "Chọn nhiều").click();
  await button(page, "Chọn cả trang").click();
  await fit(page);
  await page.screenshot({ path: info.outputPath("selection-desktop.png") });
  await button(page, "Xem trước").click();
  const panel = page.getByRole("dialog");
  await panel.getByLabel("Thao tác").selectOption("add");
  await panel.getByLabel("Thẻ cần thêm").fill("#Sao Mai");
  await expect(panel).toContainText("#Giữ lại · #Sao Mai");
  await page.setViewportSize({ width: 360, height: 800 });
  await fit(page);
  await page.screenshot({ path: info.outputPath("batch-mobile.png") });
  const pair = async () =>
    (await workspace(page)).notes
      .filter((n) => n.id === first.id || n.id === second.id)
      .sort((a, b) => a.title.localeCompare(b.title));
  expect(await pair()).toEqual([first, second]);
  await page.route(
    "**/api/note-batch",
    async (route) => {
      await route.fetch();
      await route.abort();
    },
    { times: 1 },
  );
  await button(page, "Áp dụng cho 2 ghi chú").click();
  await expect(panel.getByRole("alert")).toContainText("Chưa xác minh");
  await button(page, "Thử lại").click();
  await expect(panel).toContainText("Đã cập nhật 2 ghi chú");
  expect(await pair()).toMatchObject([
    { version: 2, tags: ["Giữ lại", "Sao Mai"] },
    { version: 2, tags: ["Sao Mai"] },
  ]);
  await button(page, "Hoàn tác").click();
  await expect(panel).toContainText("Đã hoàn tác 2 ghi chú");
  await button(page, "Xong").click();
  expect(await pair()).toMatchObject([
    { version: 3, tags: ["Giữ lại"] },
    { version: 3, tags: [] },
  ]);
});

test("an old successful list read cannot mask a newer failed sync; reconnect refreshes external edits", async ({
  page,
  context,
}) => {
  const query = "Đồng bộ " + crypto.randomUUID().slice(0, 8);
  await page.getByLabel("Tìm ghi chú").fill(query);
  const ready = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let reads = 0;
  await page.route("**/api/workspace", async (route) => {
    if (++reads === 1) {
      const response = await route.fetch();
      ready.resolve();
      await release.promise;
      await route.fulfill({ response });
    } else if (reads === 2) await route.abort();
    // Expiring the last handler while the first request is parked would
    // disable interception and let the browser complete it out of order.
    else await route.continue();
  });
  await button(page, "Đồng bộ ngay").click();
  try {
    await ready.promise;
    await add(page, query);
    await page.evaluate(() =>
      document.dispatchEvent(new Event("visibilitychange")),
    );
    await expect(button(page, "Đồng bộ lại")).toBeVisible();
  } finally {
    release.resolve();
  }
  await expect(button(page, "Đồng bộ ngay")).toBeEnabled();
  await expect(page.locator(".toast")).toContainText("Không kết nối");
  await expect(page.getByTestId("note-card")).toHaveCount(0);
  await context.setOffline(true);
  await expect(page.getByText(/Mất kết nối/)).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByTestId("note-card")).toContainText(query);
  await expect(button(page, "Đồng bộ lại")).toHaveCount(0);
});

test("an edit after preview refuses the entire move and preserves the other writer's content", async ({
  page,
}) => {
  const query = "Bản tin " + crypto.randomUUID().slice(0, 8);
  const a = await add(page, query + " A");
  const b = await add(page, query + " B");
  await button(page, "Đồng bộ ngay").click();
  await page.getByLabel("Tìm ghi chú").fill(query);
  await button(page, "Chọn nhiều").click();
  await button(page, "Chọn cả trang").click();
  await button(page, "Xem trước").click();
  await expect(page.getByRole("dialog")).toContainText("Kho kiến thức");
  const res = await page.request.patch("/api/notes/" + a.id, {
    data: {
      requestId: crypto.randomUUID(),
      version: a.version,
      body_md: "Sửa trong tab khác",
    },
  });
  expect(res.ok()).toBe(true);
  await button(page, "Áp dụng cho 2 ghi chú").click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText(
    "đã thay đổi",
  );
  const { notes } = await workspace(page);
  expect(notes.find((n) => n.id === a.id)).toMatchObject({
    state: "inbox",
    body_md: "Sửa trong tab khác",
  });
  expect(notes.find((n) => n.id === b.id)).toEqual(b);
});
