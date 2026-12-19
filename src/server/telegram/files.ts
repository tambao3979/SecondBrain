import { resolve } from "node:path";
import { isArrayBuffer } from "node:util/types";
import { Worker } from "node:worker_threads";
import { Problem } from "@/server/core";

const maxBytes = 10 * 1024 * 1024;
const maxPages = 50;
const maxChars = 50_000;

const invalidPdf = () =>
  new Problem(
    422,
    "Không đọc được PDF. Hãy xuất lại tệp PDF có chữ và gửi lại.",
    "invalid_pdf",
  );

type PdfResult =
  { text: string } | { error: "password" | "empty" | "limit" | "invalid" };

export async function readPdf(bytes: Buffer): Promise<string> {
  if (bytes.length > maxBytes)
    throw new Problem(
      413,
      "Hãy chia PDF thành các tệp tối đa 10 MiB.",
      "pdf_limit",
    );
  if (
    bytes.toString("latin1", 0, 5) !== "%PDF-" ||
    !bytes.subarray(-1024).includes("%%EOF")
  )
    throw invalidPdf();

  // Transfer only this slice, never the caller's buffer or its backing pool.
  const data = Uint8Array.from(bytes);
  let worker: Worker | undefined;
  let timer: NodeJS.Timeout | undefined;
  let result: PdfResult;
  try {
    worker = new Worker(resolve("src/server/telegram/pdf-worker.mjs"), {
      workerData: { data, maxPages, maxChars },
      transferList: [data.buffer],
      execArgv: [],
      env: {},
      stdout: true,
      stderr: true,
      resourceLimits: { maxOldGenerationSizeMb: 128 },
    });
    const pending = Promise.withResolvers<PdfResult>();
    timer = setTimeout(
      () =>
        pending.reject(
          new Problem(
            504,
            "Đọc PDF quá lâu. Hãy chia nhỏ tệp và gửi lại.",
            "timeout",
          ),
        ),
      15_000,
    );
    worker.once("message", pending.resolve);
    worker.once("error", pending.reject);
    worker.once("exit", () => pending.reject(invalidPdf()));
    result = await pending.promise;
  } catch (error) {
    if (error instanceof Problem) throw error;
    if (
      error instanceof Error &&
      "code" in error &&
      error.code === "ERR_WORKER_OUT_OF_MEMORY"
    )
      throw new Problem(
        413,
        "PDF quá phức tạp. Hãy chia nhỏ tệp rồi gửi lại.",
        "pdf_limit",
      );
    throw invalidPdf();
  } finally {
    clearTimeout(timer);
    await worker?.terminate();
  }
  if ("text" in result) return result.text;
  switch (result.error) {
    case "password":
      throw new Problem(
        422,
        "PDF có mật khẩu. Hãy gửi bản đã bỏ mật khẩu.",
        "pdf_password",
      );
    case "empty":
      throw new Problem(
        422,
        "PDF không có chữ đọc được. Nếu là bản quét, hãy nhận dạng chữ (OCR) rồi gửi lại.",
        "pdf_empty",
      );
    case "limit":
      throw new Problem(
        413,
        `Hãy chia PDF thành các phần tối đa ${maxPages} trang và ${maxChars} ký tự.`,
        "pdf_limit",
      );
    default:
      throw invalidPdf();
  }
}

// Telegram sends a single Ogg Opus stream. Check the page boundaries and
// codec headers before sharing any bytes; decoding is left to the provider.
function isVoice(bytes: Buffer) {
  // The first page contains only a 19-byte OpusHead (mapping family 0).
  if (
    bytes.length < 47 ||
    bytes[26] !== 1 ||
    bytes[27] !== 19 ||
    bytes.toString("latin1", 28, 36) !== "OpusHead" ||
    bytes[36] !== 1 ||
    ![1, 2].includes(bytes[37]) ||
    bytes[46] !== 0
  )
    return false;

  const serial = bytes.readUInt32LE(14);
  let offset = 0;
  let continued = false;
  let commentsComplete = false;
  for (let page = 0; offset + 27 <= bytes.length; page++) {
    const flags = bytes[offset + 5];
    const segments = bytes[offset + 26];
    const start = offset + 27 + segments;
    if (
      bytes.toString("latin1", offset, offset + 5) !== "OggS\0" ||
      bytes.readUInt32LE(offset + 14) !== serial ||
      bytes.readUInt32LE(offset + 18) !== page ||
      (flags & ~4) !== (page === 0 ? 2 : continued ? 1 : 0) ||
      !segments ||
      start > bytes.length
    )
      return false;
    let end = start;
    for (let i = offset + 27; i < start; i++) end += bytes[i];
    if (end > bytes.length) return false;
    if (
      page === 1 &&
      (end - start < 16 ||
        bytes.toString("latin1", start, start + 8) !== "OpusTags")
    )
      return false;
    continued = bytes[start - 1] === 255;
    if (flags & 4) {
      if (
        !commentsComplete ||
        continued ||
        end !== bytes.length ||
        end === start
      )
        return false;
      // Opus granules count 48 kHz samples, including encoder pre-skip.
      const samples =
        bytes.readBigInt64LE(offset + 6) - BigInt(bytes.readUInt16LE(38));
      if (samples > 600n * 48_000n)
        throw new Problem(
          413,
          "Hãy gửi tin nhắn thoại dài tối đa 10 phút.",
          "voice_limit",
        );
      return samples > 0n;
    }
    if (page >= 1 && !continued) commentsComplete = true;
    offset = end;
  }
  return false;
}

const invalidOutput = () =>
  new Problem(
    502,
    "Không nhận được lời thoại hợp lệ. Hãy ghi âm rõ hơn hoặc gửi văn bản.",
    "invalid_output",
  );

async function transcript(response: Response) {
  if (!response.body) throw invalidOutput();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let json = "";
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 256 * 1024) {
      await reader.cancel();
      throw invalidOutput();
    }
    json += decoder.decode(value, { stream: true });
  }
  const text: unknown = JSON.parse(json + decoder.decode())?.text;
  if (
    typeof text !== "string" ||
    text.includes("\0") ||
    text.length > maxChars ||
    !text.trim()
  )
    throw invalidOutput();
  return text.trim();
}

export async function transcribeVoice(bytes: Buffer): Promise<string> {
  if (process.env.TELEGRAM_VOICE_ENABLED !== "true")
    throw new Problem(
      403,
      "Chuyển giọng nói thành chữ đang tắt. Hãy gửi văn bản.",
      "disabled",
    );
  const key = process.env.OPENAI_API_KEY?.trim();
  if (!key)
    throw new Problem(
      503,
      "Chưa cấu hình khóa OpenAI. Hãy gửi văn bản.",
      "config",
    );
  if (bytes.length > maxBytes)
    throw new Problem(
      413,
      "Hãy gửi tin nhắn thoại tối đa 10 MiB.",
      "voice_limit",
    );
  if (!isArrayBuffer(bytes.buffer) || !isVoice(bytes))
    throw new Problem(
      415,
      "Hãy ghi lại bằng tin nhắn thoại Telegram (Ogg Opus).",
      "invalid_voice",
    );

  const audio = new Uint8Array(
    bytes.buffer,
    bytes.byteOffset,
    bytes.byteLength,
  );
  const body = new FormData();
  body.set("file", new Blob([audio], { type: "audio/ogg" }), "voice.ogg");
  body.set("model", "gpt-transcribe");
  body.set("response_format", "json");
  const signal = AbortSignal.timeout(60_000);
  try {
    const response = await fetch(
      "https://api.openai.com/v1/audio/transcriptions",
      {
        method: "POST",
        redirect: "error",
        cache: "no-store",
        headers: { Authorization: "Bearer " + key },
        body,
        signal,
      },
    );
    if (response.ok) return await transcript(response);
    // Do not parse or propagate diagnostics from an upstream error response.
    void response.body?.cancel().catch(() => undefined);
    switch (response.status) {
      case 408:
      case 504:
        throw new Problem(
          504,
          "Quá thời gian chờ chuyển giọng nói thành chữ. Hãy thử lại.",
          "timeout",
        );
      case 401:
      case 403:
        throw new Problem(
          503,
          "Hãy kiểm tra khóa và quyền truy cập OpenAI.",
          "config",
        );
      case 429:
        throw new Problem(
          429,
          "OpenAI đã hết hạn mức hoặc đang bận. Hãy thử lại sau.",
          "provider_limit",
        );
      case 400:
      case 413:
      case 415:
      case 422:
        throw new Problem(
          422,
          "Không đọc được âm thanh. Hãy ghi lại tin nhắn ngắn hơn.",
          "invalid_voice",
        );
      default:
        throw new Problem(
          502,
          "Không thể chuyển giọng nói thành chữ. Hãy thử lại sau.",
          "provider",
        );
    }
  } catch (error) {
    if (error instanceof Problem) throw error;
    if (
      signal.aborted ||
      (error instanceof Error &&
        ["AbortError", "TimeoutError"].includes(error.name))
    )
      throw new Problem(
        504,
        "Quá thời gian chờ chuyển giọng nói thành chữ. Hãy thử lại.",
        "timeout",
      );
    if (error instanceof SyntaxError) throw invalidOutput();
    throw new Problem(
      502,
      "Không kết nối được dịch vụ giọng nói. Hãy thử lại sau.",
      "network",
    );
  }
}
