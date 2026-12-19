import { X509Certificate } from "node:crypto";
import { Resolver } from "node:dns/promises";
import type { IncomingMessage } from "node:http";
import { get } from "node:https";
import { isIP } from "node:net";
import { networkInterfaces } from "node:os";
import { addAbortSignal } from "node:stream";
import { checkServerIdentity } from "node:tls";
import { load } from "cheerio/slim";
import ipaddr from "ipaddr.js";
import { Problem } from "@/server/core";

const maxBytes = 1024 * 1024;
const maxRedirects = 3;
const timeoutMs = 12_000;
const redirects = [301, 302, 303, 307, 308];
const globalIPv6 = ipaddr.IPv6.parseCIDR("2000::/3");
const unsafe = () =>
  new Problem(
    400,
    "Chỉ hỗ trợ liên kết HTTPS công khai, không có thông tin đăng nhập.",
    "website_url",
  );
const tooLarge = () =>
  new Problem(413, "Trang web quá lớn hoặc quá phức tạp.", "website_size");
const unsupported = () =>
  new Problem(
    415,
    "Chỉ hỗ trợ trang HTML hoặc văn bản không nén.",
    "website_type",
  );
const failed = () =>
  new Problem(502, "Không thể tải trang web này.", "website_fetch");

function target(input: string, base?: URL) {
  if (
    !input ||
    input.length > 4096 ||
    /[\s\\]/u.test(input) ||
    (!base && !/^https:\/\//i.test(input)) ||
    /^(?:https:)?\/{2,}[^/?#]*@/i.test(input)
  )
    throw unsafe();
  let url: URL;
  try {
    url = new URL(input, base);
  } catch {
    throw unsafe();
  }
  if (
    url.protocol !== "https:" ||
    url.port ||
    url.username ||
    url.password ||
    url.href.length > 4096
  )
    throw unsafe();
  url.hash = "";
  if (url.hostname.endsWith(".")) url.hostname = url.hostname.slice(0, -1);
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (
    !isIP(host) &&
    (host.length > 253 ||
      !host.includes(".") ||
      host
        .split(".")
        .some((part) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part)) ||
      /\.(?:localhost|local|localdomain|internal|lan|home|corp|arpa|onion|invalid)$/.test(
        host,
      ))
  )
    throw unsafe();
  return { url, host };
}

function publicAddress(address: string, local: Set<string>) {
  if (!isIP(address) || address.includes("%")) return false;
  const ip = ipaddr.parse(address);
  // A default "unicast" classification alone includes unallocated IPv6 space.
  // Azure also routes a nominally public IPv4 address to platform services.
  return (
    ip.range() === "unicast" &&
    (!(ip instanceof ipaddr.IPv6) || ip.match(globalIPv6)) &&
    address !== "168.63.129.16" &&
    !local.has(ip.toString())
  );
}

async function resolvePublic(host: string, signal: AbortSignal) {
  signal.throwIfAborted();
  let addresses = [host];
  if (!isIP(host)) {
    const resolver = new Resolver();
    const cancel = () => resolver.cancel();
    signal.addEventListener("abort", cancel, { once: true });
    const noRecords = (error: NodeJS.ErrnoException): string[] => {
      if (error.code === "ENODATA") return [];
      throw error;
    };
    try {
      const [v4, v6] = await Promise.all([
        resolver.resolve4(host).catch(noRecords),
        resolver.resolve6(host).catch(noRecords),
      ]);
      addresses = v4.concat(v6);
    } finally {
      signal.removeEventListener("abort", cancel);
      if (!signal.aborted) resolver.cancel();
    }
  }
  const local = new Set<string>();
  for (const group of Object.values(networkInterfaces()))
    for (const entry of group ?? [])
      if (isIP(entry.address))
        local.add(ipaddr.process(entry.address).toString());
  if (!addresses.length || !addresses.every((ip) => publicAddress(ip, local)))
    throw unsafe();
  return addresses[0];
}

function request(url: URL, host: string, address: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const { promise, resolve, reject } = Promise.withResolvers<IncomingMessage>();
  // Dial the checked literal directly, without a global agent, proxy, second
  // DNS lookup or reused socket. Host, SNI and certificate identity stay original.
  const req = get(
    {
      agent: false,
      hostname: address,
      port: 443,
      path: url.pathname + url.search,
      servername: isIP(host) ? "" : host,
      rejectUnauthorized: true,
      checkServerIdentity: (_, cert) => {
        // Node's DNS name conversion can discard a bare IPv6 literal. Check
        // that address against the certificate IP SAN, never a DNS name/CN.
        if (isIP(host) !== 6) return checkServerIdentity(host, cert);
        if (!new X509Certificate(cert.raw).checkIP(host))
          return new Error("Địa chỉ IP không khớp chứng chỉ máy chủ.");
      },
      signal,
      maxHeaderSize: 16 * 1024,
      headers: {
        Host: url.host,
        Accept: "text/html, text/plain",
        "Accept-Encoding": "identity",
      },
    },
    resolve,
  );
  req.on("error", reject);
  req.once("close", reject); // Closed before a response, e.g. protocol upgrade.
  return promise;
}

const omit = [
  "head",
  "title",
  "script",
  "style",
  "noscript",
  "template",
  "iframe",
  "object",
  "canvas",
  "svg",
  "nav",
  "aside",
  "footer",
  "form",
  "button",
  "audio",
  "video",
];
const blocks = [
  "article",
  "main",
  "header",
  "section",
  "div",
  "br",
  "hr",
  "p",
  "blockquote",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "li",
  "dt",
  "dd",
  "figure",
  "figcaption",
  "pre",
  "tr",
  "td",
  "th",
];

function extract(html: string) {
  // Bound DOM work independently of the byte cap. Never render or load URLs.
  let delimiters = 0;
  for (let i = 0; i < html.length; i++)
    if (html[i] === "<" && ++delimiters > 20_000) throw tooLarge();
  const $ = load(html);
  const root = $("body")[0] ?? $.root()[0];
  if (!root) return "";
  const title = $("title").first().text().replace(/\s+/g, " ").trim();
  let article = "",
    main = "";
  const parts: string[] = [];
  function walk(nodes: typeof root.children, depth: number) {
    if (depth > 128) throw tooLarge();
    for (const node of nodes) {
      if (node.type === "text") {
        parts.push(node.data.replace(/\s+/g, " "));
        continue;
      }
      if (!("attribs" in node)) continue;
      const { name, attribs } = node;
      if (
        omit.includes(name) ||
        "hidden" in attribs ||
        attribs["aria-hidden"] === "true" ||
        /(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(
          attribs.style ?? "",
        )
      )
        continue;
      const block = blocks.includes(name);
      if (block) parts.push("\n");
      const start = parts.length;
      walk(node.children, depth + 1);
      if (name === "article" && !article)
        article = parts.slice(start).join("").trim();
      if (name === "main" && !main) main = parts.slice(start).join("").trim();
      if (block) parts.push("\n");
    }
  }
  walk(root.children, 0);
  const body = (article || main || parts.join(""))
    .split("\n")
    .map((line) => line.replace(/ +/g, " ").trim())
    .filter(Boolean);
  if (!body.length) return "";
  if (title && title !== body[0]) body.unshift(title);
  return body.join("\n");
}

async function readBody(response: IncomingMessage, signal: AbortSignal) {
  const headers = response.headers;
  const type = headers["content-type"]?.split(";", 1)[0].trim().toLowerCase();
  if (
    (type !== "text/html" && type !== "text/plain") ||
    (headers["content-encoding"] ?? "identity").toLowerCase() !== "identity"
  )
    throw unsupported();
  if (Number(headers["content-length"]) > maxBytes) throw tooLarge();
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of addAbortSignal(signal, response)) {
    size += chunk.length;
    if (size > maxBytes) throw tooLarge();
    chunks.push(chunk);
  }
  if (!response.complete) throw failed();
  const charset = /;\s*charset\s*=\s*["']?([^\s;"']+)/i.exec(
    headers["content-type"] ?? "",
  )?.[1];
  let source: string;
  try {
    source = new TextDecoder(charset, { fatal: true }).decode(
      Buffer.concat(chunks, size),
    );
  } catch {
    throw unsupported();
  }
  const text = type === "text/html" ? extract(source) : source.trim();
  if (!text)
    throw new Problem(
      422,
      "Không tìm thấy văn bản trên trang.",
      "website_empty",
    );
  return text;
}

export async function readWebsite(
  url: string,
): Promise<{ text: string; url: string }> {
  const deadline = performance.now() + timeoutMs;
  const controller = new AbortController();
  const { signal } = controller;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let current = target(url);
    for (let hop = 0; ; hop++) {
      const { url, host } = current;
      const address = await resolvePublic(host, signal);
      const response = await request(url, host, address, signal);
      try {
        const status = response.statusCode ?? 0;
        if (redirects.includes(status)) {
          const location = response.headers.location;
          if (!location || hop >= maxRedirects) throw failed();
          current = target(location, url);
          continue;
        }
        if (status !== 200) throw failed();
        const text = await readBody(response, signal);
        // The event loop cannot deliver the timer during synchronous HTML parsing.
        if (performance.now() >= deadline) controller.abort();
        signal.throwIfAborted();
        return { text, url: url.href };
      } finally {
        response.destroy();
      }
    }
  } catch (error) {
    if (signal.aborted)
      throw new Problem(504, "Quá thời gian tải trang web.", "timeout");
    if (error instanceof Problem) throw error;
    throw failed();
  } finally {
    clearTimeout(timer);
  }
}
