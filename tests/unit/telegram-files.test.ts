import { deflateSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readPdf, transcribeVoice } from "@/server/telegram/files";

// Generate real, compressed PDF streams and a cross-reference table in memory.
function pdf(pages: string[], locked = false) {
  const kids = pages.map((_, i) => 4 + i * 2 + " 0 R");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${pages.length} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  for (const content of pages) {
    const stream = deflateSync(content).toString("latin1");
    objects.push(
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] " +
        "/Resources << /Font << /F1 3 0 R >> >> " +
        `/Contents ${objects.length + 2} 0 R >>`,
      `<< /Filter /FlateDecode /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    );
  }
  if (locked) {
    // Standard security dictionary with deliberately unusable credentials.
    const field = "00".repeat(32);
    objects.push(
      `<< /Filter /Standard /V 1 /R 2 /O <${field}> /U <${field}> /P -4 >>`,
    );
  }
  let file = "%PDF-1.4\n";
  let xref = "0000000000 65535 f \n";
  objects.forEach((object, i) => {
    xref += String(file.length).padStart(10, "0") + " 00000 n \n";
    file += `${i + 1} 0 obj\n${object}\nendobj\n`;
  });
  const start = file.length;
  file += `xref\n0 ${objects.length + 1}\n${xref}trailer\n`;
  file += `<< /Size ${objects.length + 1} /Root 1 0 R`;
  if (locked) file += ` /Encrypt ${objects.length} 0 R /ID [<1234> <1234>]`;
  return Buffer.from(file + ` >>\nstartxref\n${start}\n%%EOF\n`, "latin1");
}

const line = (s: string) => `BT /F1 12 Tf 10 720 Td (${s}) Tj ET`;
const scan = "q 50 0 0 50 10 10 cm BI /W 1 /H 1 /CS /G /BPC 8 ID X EI Q";
const overLimit = 10 * 1024 * 1024 + 1;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("local PDF intake", () => {
  it("keeps page order across a scan, without uploading or detaching the input", async () => {
    const request = vi.fn();
    vi.stubGlobal("fetch", request);
    const bytes = pdf([line("Ke hoach"), scan, line("Sao Mai")]);
    const original = Buffer.from(bytes);
    await expect(readPdf(bytes)).resolves.toBe("Ke hoach\n\nSao Mai");
    expect(bytes).toEqual(original);
    expect(request).not.toHaveBeenCalled();
  });

  it("distinguishes image-only input from password protection", async () => {
    await expect(readPdf(pdf([scan]))).rejects.toThrow(/OCR/);
    await expect(readPdf(pdf([line("private")], true))).rejects.toThrow(
      /mật khẩu/,
    );
  });

  it("rejects invalid headers and broken PDF objects without echoing contents", async () => {
    for (const input of ["not a file", "%PDF-1.7\nprivate\n%%EOF"]) {
      await expect(readPdf(Buffer.from(input))).rejects.toMatchObject({
        code: "invalid_pdf",
        message: expect.not.stringContaining("private"),
      });
    }
  });

  it("rejects large, many-page and compressed dense files instead of returning a prefix", async () => {
    await expect(readPdf(Buffer.alloc(overLimit))).rejects.toMatchObject({
      status: 413,
    });
    const many = pdf(Array(51).fill(line("a")));
    await expect(readPdf(many)).rejects.toMatchObject({ code: "pdf_limit" });
    const lines = `(${"a".repeat(100)}) Tj T* \n`.repeat(510);
    const dense = pdf([`BT /F1 1 Tf 1 TL 10 720 Td ${lines} ET`]);
    await expect(readPdf(dense)).rejects.toMatchObject({ code: "pdf_limit" });
  });

  it("terminates the parser on deadline", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const rejected = expect(readPdf(pdf([line("late")]))).rejects.toMatchObject(
      { code: "timeout" },
    );
    vi.advanceTimersByTime(15_000);
    await rejected;
  });
});

// Single-packet Ogg pages with valid CRCs, Opus headers and 20 ms of silence.
function page(index: number, packet: Buffer, granule = 0) {
  const header = Buffer.alloc(28);
  header.write("OggS");
  header[5] = [2, 0, 4][index];
  header.writeBigInt64LE(BigInt(granule), 6);
  header.writeUInt32LE(42, 14);
  header.writeUInt32LE(index, 18);
  header[26] = 1;
  header[27] = packet.length;
  const bytes = Buffer.concat([header, packet]);
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte << 24;
    for (let i = 0; i < 8; i++) crc = (crc << 1) ^ (crc < 0 ? 0x04c11db7 : 0);
  }
  bytes.writeUInt32LE(crc >>> 0, 22);
  return bytes;
}
function voice(samples = 960) {
  const head = Buffer.alloc(19);
  head.write("OpusHead");
  head[8] = head[9] = 1;
  head.writeUInt32LE(48000, 12);
  const tags = Buffer.alloc(16);
  tags.write("OpusTags");
  return Buffer.concat([
    page(0, head),
    page(1, tags),
    page(2, Buffer.from([0xf8, 0xff, 0xfe]), samples),
  ]);
}

describe("Telegram voice", () => {
  const request =
    vi.fn<(url: string, options: RequestInit) => Promise<Response>>();
  beforeEach(() => {
    vi.stubGlobal("fetch", request.mockReset());
    vi.stubEnv("TELEGRAM_VOICE_ENABLED", "true");
    vi.stubEnv("OPENAI_API_KEY", "private-test-key");
  });

  it("requires explicit consent and a configured key before upload", async () => {
    for (const value of [undefined, "false", "1", "TRUE"]) {
      vi.stubEnv("TELEGRAM_VOICE_ENABLED", value);
      await expect(transcribeVoice(voice())).rejects.toMatchObject({
        code: "disabled",
      });
    }
    vi.stubEnv("TELEGRAM_VOICE_ENABLED", "true");
    vi.stubEnv("OPENAI_API_KEY", "   ");
    await expect(transcribeVoice(voice())).rejects.toMatchObject({
      code: "config",
    });
    expect(request).not.toHaveBeenCalled();
  });

  it("rejects spoofed, truncated, non-Opus and oversized audio before upload", async () => {
    const wrongCodec = voice();
    wrongCodec.write("vorbis", 28);
    for (const input of [
      Buffer.alloc(0),
      Buffer.from("OggS----OpusHead"),
      wrongCodec,
      voice().subarray(0, -1),
      Buffer.concat([voice(), Buffer.from("private")]),
    ]) {
      await expect(transcribeVoice(input)).rejects.toMatchObject({
        code: "invalid_voice",
      });
    }
    for (const input of [Buffer.alloc(overLimit), voice(600 * 48000 + 1)]) {
      await expect(transcribeVoice(input)).rejects.toMatchObject({
        code: "voice_limit",
      });
    }
    expect(request).not.toHaveBeenCalled();
  });

  it("uploads only the selected Ogg bytes and returns trimmed Unicode text", async () => {
    const bytes = voice();
    const padded = Buffer.concat([
      Buffer.from("secret"),
      bytes,
      Buffer.from("secret"),
    ]);
    request.mockResolvedValueOnce(Response.json({ text: "  Hẹn ngày mai.\n" }));
    await expect(transcribeVoice(padded.subarray(6, -6))).resolves.toBe(
      "Hẹn ngày mai.",
    );
    expect(request).toHaveBeenCalledTimes(1);
    const [url, init] = request.mock.calls[0];
    expect(url).toBe("https://api.openai.com/v1/audio/transcriptions");
    expect(init).toMatchObject({
      method: "POST",
      redirect: "error",
      cache: "no-store",
      headers: { Authorization: "Bearer private-test-key" },
      signal: expect.any(AbortSignal),
    });
    const form = init.body as FormData;
    expect(form.get("model")).toBe("gpt-transcribe");
    const file = form.get("file") as File;
    expect(file.type).toBe("audio/ogg");
    expect(file.name).toMatch(/\.ogg$/);
    expect(Buffer.from(await file.arrayBuffer())).toEqual(bytes);
  });

  it("never accepts empty, malformed or overlong responses as note text", async () => {
    for (const response of [
      new Response("{"),
      Response.json({ text: 1 }),
      Response.json({ text: "  " }),
      Response.json({ text: "a\0b" }),
      Response.json({ text: "a".repeat(50_001) }),
      new Response("x".repeat(262145)),
    ]) {
      request.mockResolvedValueOnce(response);
      await expect(transcribeVoice(voice())).rejects.toMatchObject({
        code: "invalid_output",
      });
    }
  });

  it("keeps provider bodies, keys and transport diagnostics out of errors", async () => {
    for (const [status, code] of [
      [401, "config"],
      [400, "invalid_voice"],
      [429, "provider_limit"],
      [504, "timeout"],
      [503, "provider"],
    ] as const) {
      request.mockResolvedValueOnce(
        new Response("private-provider-body", { status }),
      );
      await expect(transcribeVoice(voice())).rejects.toMatchObject({
        code,
        message: expect.not.stringContaining("private"),
      });
    }
    request.mockRejectedValueOnce(new TypeError("private-test-key"));
    await expect(transcribeVoice(voice())).rejects.toMatchObject({
      code: "network",
      message: expect.not.stringContaining("private"),
    });
    request.mockRejectedValueOnce(new DOMException("private", "TimeoutError"));
    await expect(transcribeVoice(voice())).rejects.toMatchObject({
      code: "timeout",
      message: expect.not.stringContaining("private"),
    });
  });
});
