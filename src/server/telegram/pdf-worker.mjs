import { parentPort, workerData } from "node:worker_threads";
import { getDocumentProxy } from "unpdf";

const { data, maxPages, maxChars } = workerData;

async function extract() {
  const pdf = await getDocumentProxy(data, {
    verbosity: 0,
    useWorkerFetch: false,
    disableFontFace: true,
    maxImageSize: 16_777_216,
    stopAtErrors: true,
  });
  try {
    if (pdf.numPages > maxPages) return { error: "limit" };
    let text = "";
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      let content = "";
      // Stream one page at a time so a dense page can fail before the rest
      // is decoded, without returning an apparently complete partial note.
      const reader = page.streamTextContent().getReader();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        for (const item of value.items) {
          if (!("str" in item)) continue;
          content += item.str.replaceAll("\0", "") + (item.hasEOL ? "\n" : "");
          if (text.length + content.length > maxChars) {
            await reader.cancel(new Error("PDF text limit"));
            return { error: "limit" };
          }
        }
      }
      page.cleanup();
      content = content.trim();
      if (content) text += (text ? "\n\n" : "") + content;
      if (text.length > maxChars) return { error: "limit" };
    }
    return text ? { text } : { error: "empty" };
  } finally {
    await pdf.loadingTask.destroy();
  }
}

try {
  parentPort.postMessage(await extract());
} catch (error) {
  parentPort.postMessage({
    error: error?.name === "PasswordException" ? "password" : "invalid",
  });
}
