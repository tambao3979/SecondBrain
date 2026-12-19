import { z } from "zod";
import { Problem } from "@/server/core";

export type Button = { text: string; callback_data: string };
export type Reply = { text: string; buttons?: Button[][] };
export const button = (text: string, callback_data: string): Button => ({
  text,
  callback_data,
});
export function clip(value: string, limit: number) {
  return value.length <= limit
    ? value
    : value.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, "") + "…";
}
const user = z.object({ id: z.int().positive(), is_bot: z.literal(false) });
const chat = z.object({ id: z.int().positive(), type: z.literal("private") });
const file = z.object({
  file_id: z.string().min(1),
  file_size: z.int().nonnegative().optional(),
  mime_type: z.string().optional(),
});
const message = z.object({
  from: user,
  chat,
  date: z.int().positive(),
  message_id: z.int().positive(),
  text: z.string().optional(),
  caption: z.string().optional(),
  photo: z.array(file).min(1).optional(),
  document: file.optional(),
  voice: file.extend({ duration: z.int().nonnegative() }).optional(),
  forward_origin: z.unknown().optional(),
});
const callback = z.object({
  id: z.string(),
  from: user,
  message: z.object({ chat }),
  data: z.string().max(64),
});
export type Message = z.infer<typeof message>;
export type Incoming = { updateId: number } & (
  { message: Message } | { callback: z.infer<typeof callback> }
);
const update = z.object({
  update_id: z.int().nonnegative(),
  message: z.unknown().optional(),
  callback_query: z.unknown().optional(),
});
export type Update = z.infer<typeof update>;
export function authorized(u: Update, owner: number): Incoming | undefined {
  if (u.callback_query) {
    const result = callback.safeParse(u.callback_query);
    if (
      result.success &&
      result.data.from.id === owner &&
      result.data.message.chat.id === owner
    )
      return { updateId: u.update_id, callback: result.data };
    return;
  }
  const result = message.safeParse(u.message);
  if (
    result.success &&
    result.data.from.id === owner &&
    result.data.chat.id === owner
  )
    return { updateId: u.update_id, message: result.data };
}
export function pairingId(u: Update, nonce: string) {
  const result = message.safeParse(u.message);
  if (
    result.success &&
    !result.data.forward_origin &&
    result.data.from.id === result.data.chat.id &&
    result.data.text === "/id " + nonce
  )
    return result.data.from.id;
}
export class TelegramError extends Error {
  constructor(
    readonly status: number,
    readonly after = 5,
  ) {
    super("Không thể kết nối Telegram.");
  }
}
export function telegram(token: string) {
  const root = "https://api.telegram.org/";
  async function call(method: string, body: object) {
    try {
      const response = await fetch(root + "bot" + token + "/" + method, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(35000),
        redirect: "error",
        cache: "no-store",
      });
      const data = await response.json();
      if (!response.ok || data.ok !== true)
        throw new TelegramError(
          response.status,
          Number(data.parameters?.retry_after) || 5,
        );
      return data.result as unknown;
    } catch (error) {
      throw error instanceof TelegramError ? error : new TelegramError(0);
    }
  }
  return {
    async poll(offset?: number) {
      return z
        .array(update)
        .parse(
          await call("getUpdates", {
            offset,
            allowed_updates: ["message", "callback_query"],
            timeout: 20,
            limit: 10,
          }),
        );
    },
    async send(chatId: number, reply: Reply) {
      await call("sendMessage", {
        chat_id: chatId,
        text: clip(reply.text, 4000),
        link_preview_options: { is_disabled: true },
        ...(reply.buttons?.length
          ? { reply_markup: { inline_keyboard: reply.buttons } }
          : {}),
      });
    },
    async acknowledge(id: string) {
      await call("answerCallbackQuery", { callback_query_id: id });
    },
    async download(item: z.infer<typeof file>, max: number) {
      const large = () =>
        new Problem(413, "Tệp vượt giới hạn " + max / 1024 / 1024 + " MiB.");
      if ((item.file_size ?? 0) > max) throw large();
      const fileInfo = await call("getFile", { file_id: item.file_id }).catch(
        (e) => {
          if (e instanceof TelegramError && e.status === 400)
            throw new Problem(
              400,
              "Telegram không còn cung cấp tệp này. Hãy gửi lại.",
            );
          throw e;
        },
      );
      const meta = z
        .object({
          file_path: z.string().regex(/^[\w-]+\/[\w.-]+$/),
          file_size: z.int().optional(),
        })
        .safeParse(fileInfo);
      if (!meta.success || meta.data.file_path.includes(".."))
        throw new Problem(400, "Đường dẫn tệp Telegram không hợp lệ.");
      if ((meta.data.file_size ?? 0) > max) throw large();
      try {
        const r = await fetch(
          root + "file/bot" + token + "/" + meta.data.file_path,
          {
            signal: AbortSignal.timeout(30000),
            redirect: "error",
            cache: "no-store",
          },
        );
        if (!r.ok || !r.body) throw new TelegramError(r.status);
        const chunks: Uint8Array[] = [];
        let size = 0;
        const reader = r.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.length;
          if (size > max) {
            await reader.cancel();
            throw large();
          }
          chunks.push(value);
        }
        if (!size) throw new Problem(400, "Tệp Telegram trống.");
        return Buffer.concat(chunks, size);
      } catch (e) {
        if (e instanceof Problem) throw e;
        throw new Problem(502, "Không tải được tệp từ Telegram. Hãy gửi lại.");
      }
    },
  };
}
export type BotApi = ReturnType<typeof telegram>;
