import { z } from "zod";
import { login, logout, session } from "@/server/auth";
import { context } from "@/server/db";
import { dispatch } from "@/server/dispatch";
import { Problem, type Body } from "@/server/core";

export const runtime = "nodejs";
export const maxDuration = 90;
async function parse(request: Request) {
  if (request.method === "GET")
    return Object.fromEntries(new URL(request.url).searchParams);
  const mime = request.headers.get("Content-Type") ?? "";
  const image = mime.startsWith("multipart/form-data");
  const max = image ? 5 * 1024 * 1024 + 65536 : 1024 * 1024;
  const tooBig = () =>
    new Problem(413, image ? "Ảnh tối đa 5 MB." : "Nội dung quá dài.");
  if (Number(request.headers.get("content-length")) > max) throw tooBig();
  if (!image && !mime.startsWith("application/json"))
    throw new Problem(415, "Định dạng yêu cầu không hợp lệ.");
  const stream = request.body?.getReader();
  if (!stream) throw new Problem(400, "Thiếu nội dung.");
  const chunks: BlobPart[] = [];
  let length = 0;
  while (true) {
    const { value, done } = await stream.read();
    if (done) break;
    length += value.length;
    if (length > max) {
      await stream.cancel();
      throw tooBig();
    }
    chunks.push(value as BlobPart);
  }
  try {
    const data = new Response(new Blob(chunks, { type: mime }), {
      headers: { "Content-Type": mime },
    });
    if (image) {
      const form = await data.formData();
      if (form.getAll("file").length !== 1)
        throw new Problem(400, "Mỗi lần chỉ tải một ảnh.");
      return Object.fromEntries(form);
    }
    return z.record(z.string(), z.unknown()).parse(await data.json());
  } catch (err) {
    if (err instanceof Problem) throw err;
    throw new Problem(400, "Yêu cầu không hợp lệ.");
  }
}
async function handle(
  request: Request,
  route: { params: Promise<{ path: string[] }> },
) {
  let response: Response;
  try {
    const path = (await route.params).path.join("/"),
      method = request.method;
    if (method !== "GET") {
      const origin = request.headers.get("origin");
      if (
        origin &&
        (process.env.APP_ORIGIN
          ? origin !== process.env.APP_ORIGIN
          : new URL(origin).host !== request.headers.get("host"))
      )
        throw new Problem(403, "Nguồn yêu cầu không hợp lệ.");
      if (request.headers.get("sec-fetch-site") === "cross-site")
        throw new Problem(403, "Nguồn yêu cầu không hợp lệ.");
    }
    if (path === "login" && method === "POST")
      return Response.json(await login(await parse(request)));
    const expected = request.headers.get("X-Workspace");
    if (path === "logout" && method === "POST")
      return Response.json(await logout(expected));
    const user = await session();
    if (!user) throw new Problem(401, "Vui lòng đăng nhập.");
    // A different tab may have switched accounts while this editor was open.
    // Never derive the authenticated identity from this stale-page guard.
    if (expected && expected !== user.userId)
      throw new Problem(401, "Tài khoản đã thay đổi.");
    const body: Body = await parse(request);
    const result = await dispatch(
      context(user.userId),
      path,
      method,
      body,
      user.email,
    );
    response = result instanceof Response ? result : Response.json(result);
  } catch (e) {
    const code = (e as { code?: string })?.code;
    const issue =
      e instanceof Problem
        ? e
        : e instanceof z.ZodError
          ? new Problem(400, "Kiểm tra lại các trường nhập.", "validation", {
              fields: e.issues.map((i) => i.path.join(".")),
            })
          : code === "23P01" || code === "23505"
            ? new Problem(409, "Khoảng giờ hoặc dữ liệu đã tồn tại.")
            : code === "22P02" || code === "23503" || code === "23514"
              ? new Problem(400, "Dữ liệu không hợp lệ.")
              : new Problem(
                  500,
                  "Máy chủ chưa xử lý được. Vui lòng thử lại.",
                  "server",
                );
    response = Response.json(
      { message: issue.message, code: issue.code, extra: issue.extra },
      { status: issue.status },
    );
  }
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
export { handle as GET, handle as POST, handle as PATCH };
