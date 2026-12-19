import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { context } from "@/server/db";
import { Problem, type Context } from "@/server/core";
import { agy } from "./agy";
import { authorized, TelegramError, type BotApi, type Update } from "./api";
import type { Services } from "./capture";
import { handle } from "./commands";
import { morning } from "./reports";
import { sendReminders } from "./reminders";

export const tokenSchema = z.string().regex(/^[1-9]\d{3,15}:[\w-]{25,100}$/);
const config = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  SECOND_BRAIN_USER_ID: z.uuid().toLowerCase(),
  TELEGRAM_ALLOWED_USER_ID: z
    .string()
    .regex(/^[1-9]\d*$/)
    .transform(Number)
    .pipe(z.int().positive()),
  AUTO_TAG_ENABLED: z.enum(["true", "false"]).default("false"),
  TELEGRAM_VOICE_ENABLED: z.enum(["true", "false"]).default("false"),
  TELEGRAM_REMINDERS_ENABLED: z.enum(["true", "false"]).default("false"),
  AGY_COMMAND: z.string().trim().min(1).default("agy"),
  AGY_TIMEOUT_MS: z.coerce.number().int().min(5000).max(180000).default(60000),
  TELEGRAM_MORNING_TIME: z
    .string()
    .regex(/^(?:(?:0\d|1[01]):[0-5]\d)?$/)
    .default(""),
});
export function configure(env: Record<string, string | undefined>) {
  const token = tokenSchema.safeParse(env.TELEGRAM_BOT_TOKEN);
  const options = config.safeParse(env);
  const problems = options.success
    ? []
    : options.error.issues.map((i) => String(i.path[0]));
  if (!token.success) problems.push("TELEGRAM_BOT_TOKEN");
  if (env.DEMO_DIR || env.DEMO_NOW || env.DEMO_PASSWORD)
    problems.push("không dùng chế độ demo");
  if (env.AUTO_CREATE_TASK === "true" || env.AUTO_CREATE_EVENT === "true")
    problems.push("việc và lịch luôn cần xác nhận");
  if (
    (env.TELEGRAM_VOICE_ENABLED === "true" || env.VISION_MODE === "live") &&
    !env.OPENAI_API_KEY
  )
    problems.push("OPENAI_API_KEY");
  if (env.VISION_MODE === "live" && !env.OPENAI_MODEL)
    problems.push("OPENAI_MODEL");
  if (!options.success || !token.success || problems.length)
    throw new Problem(400, "Kiểm tra .env.local: " + problems.join(", ") + ".");
  const c = options.data;
  return {
    token: token.data,
    botId: Number(token.data.split(":")[0]),
    chatId: c.TELEGRAM_ALLOWED_USER_ID,
    userId: c.SECOND_BRAIN_USER_ID,
    at: c.TELEGRAM_MORNING_TIME,
    reminders: c.TELEGRAM_REMINDERS_ENABLED === "true",
    ai:
      c.AUTO_TAG_ENABLED === "true"
        ? agy(c.AGY_COMMAND, c.AGY_TIMEOUT_MS)
        : undefined,
  };
}
export async function processUpdate(
  ctx: Context,
  services: Services,
  api: BotApi,
  update: Update,
) {
  const input = authorized(update, services.chatId);
  if (!input) return;
  if ("callback" in input)
    await api.acknowledge(input.callback.id).catch(() => undefined);
  const replies = await handle(ctx, input, services);
  for (const reply of replies) {
    for (;;) {
      try {
        await api.send(services.chatId, reply);
        break;
      } catch (error) {
        if (!(error instanceof TelegramError) || error.status !== 429)
          throw error;
        await sleep(error.after * 1000);
      }
    }
  }
}
export async function run(options: ReturnType<typeof configure>, api: BotApi) {
  const { userId, botId, chatId, ai, at } = options;
  const services = { botId, chatId, ai, download: api.download };
  const cleanupSql =
    "delete from telegram_drafts where user_id=$1 and expires_at<=now()";
  await context(userId).tx((db) => db.q(cleanupSql, [userId]));
  console.log(
    "Đã kết nối Second Brain. Đang chờ tin riêng Telegram. Dừng bằng Ctrl+C.",
  );
  // Keep the clock independent of long polling, slow AGY jobs and media processing.
  let sending = false,
    resumeAfter = 0;
  async function notify() {
    if (sending || Date.now() < resumeAfter) return;
    sending = true;
    try {
      await sendReminders(context(userId), services, api.send);
    } catch (error) {
      if (error instanceof TelegramError)
        resumeAfter = Date.now() + error.after * 1000;
      console.warn("Không gửi được nhắc lịch Telegram. Kiểm tra kết nối.");
    } finally {
      sending = false;
    }
  }
  const clock = options.reminders ? setInterval(notify, 15000) : undefined;
  if (clock) void notify();
  try {
    let offset: number | undefined;
    let cleaned = Date.now(),
      checked = 0,
      lastFailure: number | undefined,
      failures = 0;
    for (;;) {
      try {
        if (Date.now() - cleaned >= 3600000) {
          await context(userId).tx((db) => db.q(cleanupSql, [userId]));
          cleaned = Date.now();
        }
        if (at && Date.now() - checked >= 60000) {
          checked = Date.now();
          await morning(context(userId), services, at, api.send);
        }
        for (const update of await api.poll(offset)) {
          try {
            await processUpdate(context(userId), services, api, update);
          } catch (e) {
            // Do not advance the offset during transient failures; receipts make write retries safe.
            if (e instanceof TelegramError && e.status !== 400) throw e;
            if (lastFailure !== update.update_id) {
              lastFailure = update.update_id;
              failures = 0;
            }
            if (++failures < 3) throw e;
            await api.send(chatId, {
              text: "Chưa xác minh được kết quả. Kiểm tra Second Brain trước khi gửi lại.",
            });
          }
          offset = update.update_id + 1;
        }
      } catch (e) {
        if (
          e instanceof TelegramError &&
          [401, 403, 404, 409].includes(e.status)
        )
          throw e;
        console.warn("Gián đoạn khi xử lý Telegram. Đang chờ thử lại.");
        await sleep(e instanceof TelegramError ? e.after * 1000 : 5000);
      }
    }
  } finally {
    clearInterval(clock);
  }
}
