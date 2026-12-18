import { createHash } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import sharp from "sharp";
import { formats, maxBytes, uploadLimit } from "@/domain/vision";
import { Problem } from "@/server/core";

export const digest = (input: string | Uint8Array) =>
  createHash("sha256").update(input).digest("hex");
export async function prepareImage(file: unknown) {
  if (!(file instanceof File) || !file.size || !formats.includes(file.type))
    throw new Problem(415, uploadLimit);
  if (file.size > maxBytes) throw new Problem(413, uploadLimit);
  const raw = Buffer.from(await file.arrayBuffer());
  try {
    const image = sharp(raw, {
      limitInputPixels: 24_000_000,
      failOn: "warning",
    });
    const meta = await image.metadata();
    if ("image/" + meta.format !== file.type || (meta.pages ?? 1) !== 1)
      throw new Problem(
        415,
        "Định dạng ảnh không đúng hoặc ảnh động. " + uploadLimit,
      );
    // Re-encode (strip EXIF, XMP, ICC, GPS, etc.) after rotation.
    const bytes = await image.autoOrient().toBuffer();
    if (bytes.length > maxBytes)
      throw new Problem(
        413,
        "Ảnh sau xử lý vượt quá 5 MB. Hãy giảm độ phân giải.",
      );
    return { bytes, mime: file.type, sha: digest(bytes), input: digest(raw) };
  } catch (error) {
    if (error instanceof Problem) throw error;
    if (error instanceof Error && /pixel limit/i.test(error.message))
      throw new Problem(413, uploadLimit);
    throw new Problem(415, "Không giải mã được ảnh. " + uploadLimit);
  }
}

const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const key = new RegExp("^" + uuid + "/" + uuid + "$");
function disk(path: string) {
  if (!key.test(path)) throw new Problem(400, "Đường dẫn ảnh không hợp lệ.");
  const root = process.env.DEMO_DIR;
  if (!root) return null;
  if (!isAbsolute(root))
    throw new Problem(503, "Thư mục ảnh chưa cấu hình đúng.");
  return join(root, "images", path);
}
function unavailable() {
  return new Problem(
    503,
    "Không truy cập được kho ảnh. Vui lòng thử lại.",
    "storage",
  );
}
async function request(
  path: string,
  method: string,
  type?: string,
  body?: BodyInit,
) {
  const host = process.env.SUPABASE_URL,
    secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!host || !secret) throw unavailable();
  const response = await fetch(
    host.replace(/\/$/, "") + "/storage/v1/object/images" + path,
    {
      method,
      body,
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
      headers: {
        apikey: secret,
        Authorization: "Bearer " + secret,
        ...(type ? { "Content-Type": type } : {}),
        ...(method === "POST" ? { "x-upsert": "true" } : {}),
      },
    },
  );
  if (!response.ok) throw unavailable();
  return response;
}
export async function readImage(path: string): Promise<Uint8Array> {
  const file = disk(path);
  try {
    return file
      ? await readFile(file)
      : new Uint8Array(await (await request("/" + path, "GET")).arrayBuffer());
  } catch {
    throw unavailable();
  }
}
export async function writeImage(
  path: string,
  mime: string,
  bytes: Buffer<ArrayBufferLike>,
) {
  const file = disk(path);
  try {
    if (file) {
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, bytes, { mode: 0o600 });
    } else
      await (
        await request("/" + path, "POST", mime, bytes as Buffer<ArrayBuffer>)
      ).body?.cancel();
  } catch {
    throw unavailable();
  }
}
export async function removeImages(paths: string[]) {
  if (!paths.length) return;
  const files = paths.map(disk);
  try {
    if (files[0]) {
      for (const file of files) if (file) await rm(file, { force: true });
    } else
      for (let i = 0; i < paths.length; i += 100) {
        await (
          await request(
            "",
            "DELETE",
            "application/json",
            JSON.stringify({ prefixes: paths.slice(i, i + 100) }),
          )
        ).body?.cancel();
      }
  } catch {
    throw unavailable();
  }
}
