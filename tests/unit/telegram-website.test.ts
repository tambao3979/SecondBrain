import { EventEmitter } from "node:events";
import type { RequestOptions } from "node:https";
import { PassThrough } from "node:stream";
import type { DetailedPeerCertificate } from "node:tls";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readWebsite } from "@/server/telegram/website";

const net = vi.hoisted(() => ({
  resolve4: vi.fn<(host: string) => Promise<string[]>>(),
  resolve6: vi.fn<(host: string) => Promise<string[]>>(),
  cancel: vi.fn(),
  get: vi.fn<
    (
      options: RequestOptions,
      callback: (reply: PassThrough) => void,
    ) => EventEmitter
  >(),
}));
vi.mock("node:dns/promises", () => ({
  Resolver: class {
    resolve4 = net.resolve4;
    resolve6 = net.resolve6;
    cancel = net.cancel;
  },
}));
vi.mock("node:os", () => ({
  networkInterfaces: () => ({ ethernet: [{ address: "8.8.4.4" }] }),
}));
vi.mock("node:https", () => ({ get: net.get }));

const link = "https://news.example.org/story";
const html = { "content-type": "text/html; charset=UTF-8" };
function reply(
  body: string | Buffer | null,
  statusCode = 200,
  headers: Record<string, string> = html,
) {
  const res = Object.assign(new PassThrough(), {
    statusCode,
    headers,
    complete: body !== null,
  });
  net.get.mockImplementationOnce((_, respond) => {
    queueMicrotask(() => {
      respond(res);
      if (body !== null) res.end(body);
    });
    return new EventEmitter();
  });
  return res;
}

beforeEach(() => {
  vi.resetAllMocks();
  net.resolve4.mockResolvedValue(["93.184.216.34"]);
  net.resolve6.mockRejectedValue(
    Object.assign(new Error(), { code: "ENODATA" }),
  );
  vi.stubGlobal(
    "fetch",
    vi.fn().mockRejectedValue(new Error("Unexpected fetch")),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("website destinations", () => {
  it.each([
    "http://news.example.org/",
    "file:///tmp/notes",
    "not a link",
    "https://user:pass@news.example.org/",
    "https://@news.example.org/",
    "https://news.example.org:444/",
    "https://localhost/",
    "https://a.local./",
    "https://metadata.google.internal/",
    "https://printer/",
    "https://0/",
    "https://127.1/",
    "https://0x7f000001/",
    "https://2130706433/",
    "https://10.8.7.6/",
    "https://172.31.255.255/",
    "https://192.168.1.2/",
    "https://169.254.169.254/",
    "https://168.63.129.16/",
    "https://100.100.100.200/",
    "https://192.0.2.1/",
    "https://198.18.0.1/",
    "https://239.1.2.3/",
    "https://[::]/",
    "https://[::1]/",
    "https://[::ffff:127.0.0.1]/",
    "https://[::a00:1]/",
    "https://[fd00:ec2::254]/",
    "https://[fe80::1]/",
    "https://[ff02::1]/",
    "https://[64:ff9b::a00:1]/",
    "https://[2002:7f00:1::]/",
    "https://[2001:db8::1]/",
    "https://[3fff::1]/",
    "https://[100::1]/",
  ])("refuses %s before contacting a server", async (url) => {
    await expect(readWebsite(url)).rejects.toMatchObject({
      code: "website_url",
    });
    expect(net.get).not.toHaveBeenCalled();
    expect(net.resolve4).not.toHaveBeenCalled();
  });

  it("rejects mixed public and private DNS answers in either family", async () => {
    net.resolve4.mockResolvedValueOnce(["93.184.216.34", "10.1.1.1"]);
    await expect(readWebsite(link)).rejects.toMatchObject({ status: 400 });
    net.resolve6.mockResolvedValueOnce(["::ffff:169.254.169.254"]);
    await expect(readWebsite(link)).rejects.toMatchObject({ status: 400 });
    expect(net.get).not.toHaveBeenCalled();
  });

  it("pins each hop to a checked IP but verifies the original TLS name", async () => {
    net.resolve4
      .mockResolvedValueOnce(["93.184.216.34"])
      .mockResolvedValueOnce([]);
    net.resolve6
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(["2606:4700:4700::1111"]);
    const redirect = reply(null, 302, {
      location: "//pages.example.org:443/a?b=2#frag",
    });
    reply("<p>Đọc</p>");
    await expect(readWebsite(link)).resolves.toEqual({
      text: "Đọc",
      url: "https://pages.example.org/a?b=2",
    });
    expect(redirect.destroyed).toBe(true);
    const [[first], [last]] = net.get.mock.calls;
    expect(first).toMatchObject({
      hostname: "93.184.216.34",
      servername: "news.example.org",
    });
    expect(last).toMatchObject({
      agent: false,
      hostname: "2606:4700:4700::1111",
      port: 443,
      servername: "pages.example.org",
      rejectUnauthorized: true,
      path: "/a?b=2",
      headers: { Host: "pages.example.org", "Accept-Encoding": "identity" },
    });
    const cert = {
      subjectaltname: "DNS:pages.example.org",
    } as DetailedPeerCertificate;
    expect(
      last.checkServerIdentity!(String(last.hostname), cert),
    ).toBeUndefined();
    expect(
      first.checkServerIdentity!(String(first.hostname), cert),
    ).toBeInstanceOf(Error);
  });

  it("uses IP certificate validation without SNI for an IPv6 literal", async () => {
    reply("<main>Page</main>");
    await readWebsite("https://[2606:4700:4700::1111]/");
    expect(net.resolve6).not.toHaveBeenCalled();
    const [[options]] = net.get.mock.calls;
    expect(options).toMatchObject({
      hostname: "2606:4700:4700::1111",
      servername: "",
      headers: { Host: "[2606:4700:4700::1111]" },
    });
    // Public test certificate with a single iPAddress SAN, no private key.
    const cert = {
      raw: Buffer.from(
        `MIIBpzCCAUygAwIBAgIUJ58aPKEAi1JsmseR5PqLsvVONkkwCgYIKoZIzj0EAwIw
GjEYMBYGA1UEAwwPZml4dHVyZS5pbnZhbGlkMB4XDTI2MTIxOTAyNTUwM1oXDTM2
MTIxNjAyNTUwM1owGjEYMBYGA1UEAwwPZml4dHVyZS5pbnZhbGlkMFkwEwYHKoZI
zj0CAQYIKoZIzj0DAQcDQgAESjDvj2hVylwHtfCSFikbN4O0w6O3A797DuKm8Krt
JjBOlGbM7PfCKHEOBhWVqlbTyNSItPgqwoQKo6ldHucKIaNwMG4wHQYDVR0OBBYE
FHmxobXl5xwhQpyd6/7GYQQihSrsMB8GA1UdIwQYMBaAFHmxobXl5xwhQpyd6/7G
YQQihSrsMA8GA1UdEwEB/wQFMAMBAf8wGwYDVR0RBBQwEocQJgZHAEcAAAAAAAAA
AAARETAKBggqhkjOPQQDAgNJADBGAiEAmQ8kQQcOvUc4aiCE1DLgBziHApZurrDj
5+h3jZN9oOACIQCyt5DQcHgAspJjoMBscmMni//ki/xS8dWj8bt/Wrpp0w==`,
        "base64",
      ),
    } as DetailedPeerCertificate;
    expect(
      options.checkServerIdentity!("2606:4700:4700::1111", cert),
    ).toBeUndefined();
    reply("<main>Other</main>");
    await readWebsite("https://[2606:4700:4700::1001]/");
    const [other] = net.get.mock.calls[1];
    expect(other.checkServerIdentity!("2606:4700:4700::1001", cert)).toBeInstanceOf(Error);
  });

  it.each([
    "http://news.example.org",
    "//169.254.169.254/",
    "https://[::1]/",
    "//user@news.example.org/",
    "//news.example.org:8080/",
  ])("blocks redirect to %s", async (location) => {
    const redirect = reply(null, 307, { location });
    await expect(readWebsite(link)).rejects.toMatchObject({ status: 400 });
    expect(net.get).toHaveBeenCalledTimes(1);
    expect(redirect.destroyed).toBe(true);
  });

  it("rechecks DNS even for a relative redirect, and stops loops", async () => {
    net.resolve4
      .mockResolvedValueOnce(["93.184.216.34"])
      .mockResolvedValueOnce(["127.0.0.1"]);
    reply(null, 301, { location: "../new" });
    await expect(readWebsite(link)).rejects.toMatchObject({ status: 400 });
    expect(net.get).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 4; i++) reply(null, 308, { location: "/loop" });
    await expect(readWebsite(link)).rejects.toMatchObject({ status: 502 });
    expect(net.get).toHaveBeenCalledTimes(5);
  });
});

describe("static page intake", () => {
  it("keeps article lines, entities and inline punctuation, not active or hidden content", async () => {
    reply(`<html><head><title> Tin &amp; ảnh </title><style>body {color:red}</style></head>
      <body>Outside<main>Other<article><h1>Tiêu đề</h1><nav>Menu</nav>
      <p>Xin <strong>chào</strong>!<br>Đọc&nbsp;<a href="/more">tiếp</a>.</p>
      <p hidden>hidden</p><div aria-hidden="true">ad</div><span style="display: none">trap</span>
      <script src="/run">fetch('/leak')</script><style>css</style><noscript>fallback</noscript>
      <iframe src="/frame">frame</iframe><template>clone</template><img src="/pic">
      <footer>footer</footer></article></main></body></html>`);
    await expect(readWebsite(link)).resolves.toEqual({
      url: link,
      text: "Tin & ảnh\nTiêu đề\nXin chào!\nĐọc tiếp.",
    });
    expect(net.get).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("falls back to main then body, without repeating the heading", async () => {
    reply(
      "<title>Page</title><body>Other<main><article> </article><h1>Page</h1><p>Content</p></main></body>",
    );
    reply("<body><p>One</p><p>Two</p></body>");
    reply("<title>App</title><script>createApp()</script>");
    expect((await readWebsite(link)).text).toBe("Page\nContent");
    expect((await readWebsite(link)).text).toBe("One\nTwo");
    await expect(readWebsite(link)).rejects.toMatchObject({ status: 422 });
  });

  it("decodes plain text by charset, preserving literal markup and rejecting broken UTF-8", async () => {
    reply(Buffer.from("<p>caf\xe9</p>", "latin1"), 200, {
      "content-type": "text/plain; charset=iso-8859-1",
    });
    expect((await readWebsite(link)).text).toBe("<p>café</p>");
    reply(Buffer.from([0xff]));
    await expect(readWebsite(link)).rejects.toMatchObject({ status: 415 });
  });

  it("rejects compressed, non-text, and failed responses without waiting for their bodies", async () => {
    for (const [status, headers, expected] of [
      [200, { ...html, "content-encoding": "gzip" }, 415],
      [200, { "content-type": "application/pdf" }, 415],
      [404, html, 502],
      [302, {}, 502],
      [200, { ...html, "content-length": "1048577" }, 413],
    ] as const) {
      const res = reply(null, status, headers);
      await expect(readWebsite(link)).rejects.toMatchObject({
        status: expected,
      });
      expect(res.destroyed).toBe(true);
    }
  });

  it("counts streamed bytes without Content-Length and bounds DOM depth", async () => {
    const res = reply(null);
    res.write(Buffer.alloc(1024 * 1024, 65));
    res.write("é");
    await expect(readWebsite(link)).rejects.toMatchObject({ status: 413 });
    expect(res.destroyed).toBe(true);
    reply("<div>".repeat(150) + "too deep");
    await expect(readWebsite(link)).rejects.toMatchObject({ status: 413 });
  });

  it("cancels a stalled resolver and does not expose upstream errors", async () => {
    vi.useFakeTimers();
    const { promise, reject } = Promise.withResolvers<string[]>();
    net.resolve4.mockReturnValueOnce(promise);
    net.cancel.mockImplementationOnce(() =>
      reject(new Error("resolver details")),
    );
    const pending = expect(readWebsite(link)).rejects.toMatchObject({
      status: 504,
    });
    await vi.advanceTimersByTimeAsync(12_001);
    await pending;
    expect(net.get).not.toHaveBeenCalled();
    net.resolve4.mockRejectedValueOnce(new Error("resolver details"));
    await expect(readWebsite(link + "?secret=yes")).rejects.toMatchObject({
      status: 502,
      message: expect.not.stringMatching(
        /resolver details|secret|news\.example/,
      ),
    });
  });

  it("aborts and destroys a stalled body at the same deadline as the first hop", async () => {
    vi.useFakeTimers();
    reply(null, 303, { location: "/slow" });
    const res = reply(null);
    const pending = expect(readWebsite(link)).rejects.toMatchObject({
      status: 504,
    });
    await vi.advanceTimersByTimeAsync(12_001);
    await pending;
    const [[first], [last]] = net.get.mock.calls;
    expect(last.signal).toBe(first.signal);
    expect(last.signal?.aborted).toBe(true);
    expect(res.destroyed).toBe(true);
  });
});
