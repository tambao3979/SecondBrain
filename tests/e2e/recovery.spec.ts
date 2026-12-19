import { expect, test, type Dialog, type Page } from "@playwright/test";
import type { Note, Workspace } from "../../src/domain/model";

async function workspace(page: Page): Promise<Workspace> {
  return (await page.request.get("/api/workspace")).json();
}

async function openCapture(page: Page) {
  await page
    .locator(".shortcuts")
    .getByText("Ghi nhanh", { exact: true })
    .click();
}

async function openNote(page: Page) {
  const title = "Phục hồi " + crypto.randomUUID();
  const response = await page.request.post("/api/notes", {
    data: { requestId: crypto.randomUUID(), title, body_md: "Trước khi sửa" },
  });
  expect(response.ok()).toBe(true);
  const note: Note = await response.json();
  // Force a fresh document so Desk's initial workspace includes this note.
  await page.goto("/?recovery=" + note.id + "#note-" + note.id);
  await expect(page.getByTestId("note-title")).toHaveValue(title);
  return note;
}

async function reload(page: Page) {
  const accept = (dialog: Dialog) => dialog.accept();
  page.on("dialog", accept);
  try {
    await page.reload();
  } finally {
    page.off("dialog", accept);
  }
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Mở không gian của Bình" }).click();
  await expect(page.locator(".shortcuts")).toBeVisible();
});

test("capture is tab-local, keeps a cancelled leave and forgets an explicit discard", async ({
  page,
  context,
}) => {
  await openCapture(page);
  const title = "Ý tưởng " + crypto.randomUUID();
  const body = page.getByTestId("capture-body");
  await body.fill(title);
  page.once("dialog", (dialog) => dialog.dismiss());
  await page.getByRole("button", { name: "Đóng", exact: true }).click();
  await expect(body).toHaveValue(title);
  const separate = await context.newPage();
  await separate.goto("/");
  await openCapture(separate);
  await expect(separate.getByTestId("capture-body")).toHaveValue("");
  await separate.close();
  await reload(page);
  await page.getByRole("button", { name: "Xem bản nháp" }).click();
  await expect(page.getByTestId("recovery-prompt")).toContainText(title);
  await page.getByTestId("recovery-restore").click();
  await expect(body).toHaveValue(title);
  await reload(page);
  await openCapture(page);
  await page.getByTestId("recovery-discard").click();
  await expect(body).toHaveValue("");
  await page.reload();
  await openCapture(page);
  await expect(body).toHaveValue("");
  expect((await workspace(page)).notes.some((n) => n.title === title)).toBe(
    false,
  );
});

test("signing out clears a recoverable capture without removing unrelated tab data", async ({
  page,
}) => {
  await page.evaluate(() => sessionStorage.setItem("unrelated", "keep"));
  await openCapture(page);
  await page.getByTestId("capture-body").fill("Ghi nhanh riêng trong tab");
  await reload(page);
  await expect(
    page.getByRole("button", { name: "Xem bản nháp" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Tài khoản", exact: true }).click();
  await page.getByRole("button", { name: "Đăng xuất", exact: true }).click();
  await page.getByRole("button", { name: "Mở không gian của Bình" }).click();
  await openCapture(page);
  await expect(page.getByTestId("capture-body")).toHaveValue("");
  expect(await page.evaluate(() => sessionStorage.getItem("unrelated"))).toBe(
    "keep",
  );
});
test("lost capture response and failed follow-up PATCH both survive reload without creating another note", async ({
  page,
}) => {
  await openCapture(page);
  const title = "Sổ tay " + crypto.randomUUID();
  const body = page.getByTestId("capture-body");
  const save = page.getByTestId("capture-save");
  const restore = page.getByTestId("recovery-restore");
  const alert = page.getByRole("dialog").getByRole("alert");
  const posts: unknown[] = [];
  const patches: unknown[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/api/notes") && request.method() === "POST")
      posts.push(request.postDataJSON());
    if (request.url().includes("/api/notes/") && request.method() === "PATCH")
      patches.push(request.postDataJSON());
  });
  await page.route(
    "**/api/notes",
    async (route) => {
      await route.fetch();
      await route.abort();
    },
    { times: 1 },
  );
  await body.fill(title);
  await save.click();
  await expect(alert).toContainText("Chưa lưu");
  const created = (await workspace(page)).notes.find((n) => n.title === title)!;
  expect(created.body_md).toBe(title);
  const newer = title + "\nBổ sung";
  await body.fill(newer);
  await reload(page);
  await openCapture(page);
  await restore.click();
  await expect(body).toHaveValue(newer);
  expect(posts).toHaveLength(1);
  await page.route("**/api/notes/" + created.id, (route) => route.abort(), {
    times: 1,
  });
  await save.click();
  await expect(alert).toContainText("Chưa lưu");
  expect(posts).toEqual([posts[0], posts[0]]);
  await reload(page);
  await openCapture(page);
  await restore.click();
  await save.click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(patches).toEqual([patches[0], patches[0]]);
  expect(
    (await workspace(page)).notes.filter((n) => n.title === title),
  ).toMatchObject([
    { id: created.id, version: created.version + 1, body_md: newer },
  ]);
  await page.reload();
  await openCapture(page);
  await expect(body).toHaveValue("");
});

test("editor does not retry a lost response before consent and drains newer text using the confirmed version", async ({
  page,
}) => {
  const note = await openNote(page);
  const path = "**/api/notes/" + note.id;
  const body = page.getByTestId("note-body");
  const sent: unknown[] = [];
  const releaseReplay = Promise.withResolvers<void>();
  await page.route(path, async (route) => {
    sent.push(route.request().postDataJSON());
    if (sent.length === 1) {
      await route.fetch();
      await route.abort();
    } else {
      if (sent.length === 2) await releaseReplay.promise;
      await route.continue();
    }
  });
  await body.fill("Bản đã gửi");
  await expect(page.getByTestId("note-retry")).toBeVisible();
  await reload(page);
  await expect(page.getByTestId("recovery-prompt")).toContainText("Bản đã gửi");
  await expect(body).toHaveCount(0);
  await page.evaluate(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(sent).toHaveLength(1);
  await page.getByTestId("recovery-restore").click();
  try {
    await expect(page.getByTestId("note-status")).toContainText("Đang lưu");
    await body.fill("Bản đã bổ sung");
  } finally {
    releaseReplay.resolve();
  }
  await expect(page.getByTestId("note-status")).toContainText("Đã lưu");
  expect(sent).toEqual([
    sent[0],
    sent[0],
    expect.objectContaining({
      version: note.version + 1,
      body_md: "Bản đã bổ sung",
    }),
  ]);
  await page.reload();
  await expect(body).toHaveValue("Bản đã bổ sung");
});

test("discarding an unconfirmed edit never writes it or clears another draft", async ({
  page,
}) => {
  await openCapture(page);
  const separate = "Để sau " + crypto.randomUUID();
  await page.getByTestId("capture-body").fill(separate);
  await reload(page);
  const note = await openNote(page);
  const path = "**/api/notes/" + note.id;
  await page.route(path, (route) => route.abort());
  await page.getByTestId("note-title").fill("Không lưu " + crypto.randomUUID());
  await expect(page.getByTestId("note-retry")).toBeVisible();
  await reload(page);
  await page.unroute(path);
  await page.getByTestId("recovery-discard").click();
  await expect(page.getByTestId("note-title")).toHaveValue(note.title);
  await page.reload();
  await expect(page.getByTestId("note-title")).toHaveValue(note.title);
  await page.getByRole("button", { name: "Đóng", exact: true }).click();
  await openCapture(page);
  await expect(page.getByTestId("recovery-prompt")).toContainText(separate);
  expect(
    (await workspace(page)).notes.find((n) => n.id === note.id),
  ).toMatchObject({
    version: note.version,
    title: note.title,
  });
});
test("a note trashed from another tab while offline can be recovered as a copy only", async ({
  page,
}) => {
  const note = await openNote(page);
  const path = "**/api/notes/" + note.id;
  await page.route(path, (route) => route.abort());
  await page.getByTestId("note-body").fill("Phần chưa kịp lưu");
  await expect(page.getByTestId("note-retry")).toBeVisible();
  const discarded = await page.request.patch("/api/notes/" + note.id, {
    data: {
      requestId: crypto.randomUUID(),
      version: note.version,
      deleted_at: true,
    },
  });
  expect(discarded.ok()).toBe(true);
  await reload(page);
  await page.unroute(path);
  await page.getByTestId("recovery-restore").click();
  await expect(page.getByTestId("note-conflict")).toContainText(
    "Trong thùng rác",
  );
  await expect(page.getByText("Ghi đè bằng bản của tôi")).toHaveCount(0);
  await page.getByTestId("note-copy").click();
  await expect(page).not.toHaveURL(new RegExp("#note-" + note.id + "$"));
  const { notes } = await workspace(page);
  expect(notes.find((n) => n.id === note.id)).toEqual(await discarded.json());
  expect(
    notes.filter((n) => n.title === note.title && !n.deleted_at),
  ).toMatchObject([{ body_md: "Phần chưa kịp lưu" }]);
});

test("offline edits stay separate from a newer server version after reload; saving a copy preserves both", async ({
  page,
}) => {
  const note = await openNote(page);
  const path = "**/api/notes/" + note.id;
  await page.route(path, (route) => route.abort());
  const body = page.getByTestId("note-body");
  await body.fill("Bản riêng");
  await expect(page.getByTestId("note-retry")).toBeVisible();
  const external = await page.request.patch("/api/notes/" + note.id, {
    data: {
      requestId: crypto.randomUUID(),
      version: note.version,
      body_md: "Bản ở nơi khác",
    },
  });
  expect(external.ok()).toBe(true);
  await reload(page);
  await page.unroute(path);
  const unexpected: string[] = [];
  page.on("request", (request) => {
    if (
      request.method() === "PATCH" &&
      request.url().endsWith("/api/notes/" + note.id)
    )
      unexpected.push(request.url());
  });
  await page.getByTestId("recovery-restore").click();
  await expect(page.getByTestId("note-conflict")).toContainText(
    "Bản ở nơi khác",
  );
  await expect(body).toHaveValue("Bản riêng");
  await body.fill("Bản riêng đã sửa");
  await body.press("Control+Enter");
  await page.getByTestId("note-copy").click();
  await expect(page).not.toHaveURL(new RegExp("#note-" + note.id + "$"));
  await expect(page.getByTestId("note-conflict")).toHaveCount(0);
  await expect(body).toHaveValue("Bản riêng đã sửa");
  expect(unexpected).toEqual([]);
  const notes = (await workspace(page)).notes.filter(
    (n) => n.title === note.title,
  );
  expect(notes.find((n) => n.id === note.id)).toMatchObject({
    version: note.version + 1,
    body_md: "Bản ở nơi khác",
  });
  expect(notes.filter((n) => n.id !== note.id)).toMatchObject([
    { body_md: "Bản riêng đã sửa" },
  ]);
  await page.goto("/?original=1#note-" + note.id);
  await expect(body).toHaveValue("Bản ở nơi khác");
});
