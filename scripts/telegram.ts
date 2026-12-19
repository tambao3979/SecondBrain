import { randomBytes } from "node:crypto";
import { Problem } from "@/server/core";
import { telegram, pairingId, TelegramError } from "@/server/telegram/api";
import { configure, run, tokenSchema } from "@/server/telegram/worker";

async function identify() {
  const token = tokenSchema.safeParse(process.env.TELEGRAM_BOT_TOKEN);
  if (!token.success)
    throw new Problem(400, "Điền TELEGRAM_BOT_TOKEN trong .env.local trước.");
  const api = telegram(token.data);
  const code = randomBytes(8).toString("hex");
  console.log("Trong 2 phút tới, nhắn riêng cho bot: /id " + code);
  let offset: number | undefined;
  const until = Date.now() + 120000;
  while (Date.now() < until) {
    for (const item of await api.poll(offset)) {
      const id = pairingId(item, code);
      if (id) {
        console.log("Điền vào .env.local: TELEGRAM_ALLOWED_USER_ID=" + id);
        return;
      }
      offset = item.update_id + 1;
    }
  }
  throw new Problem(
    408,
    "Hết thời gian ghép nối. Chạy lại npm run telegram:id.",
  );
}
async function main() {
  const mode = process.argv[2];
  if (mode === "--id") return identify();
  if (mode && mode !== "--check")
    throw new Problem(400, "Chỉ hỗ trợ --check hoặc --id.");
  const options = configure(process.env);
  console.log(
    "Cấu hình hợp lệ · AGY: " +
      (options.ai ? "bật" : "tắt") +
      " · báo cáo: " +
      (options.at || "tắt") +
      " · nhắc lịch: " +
      (options.reminders ? "bật" : "tắt") +
      " · thoại: " +
      (process.env.TELEGRAM_VOICE_ENABLED === "true" ? "bật" : "tắt"),
  );
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY)
    console.warn("Thiếu cấu hình Supabase Storage để lưu ảnh.");
  if (mode === "--check") return;
  await run(options, telegram(options.token));
}
main().catch((error: unknown) => {
  if (error instanceof Problem) console.error(error.message);
  else if (error instanceof TelegramError)
    console.error(
      error.status === 409
        ? "Bot đang dùng webhook hoặc worker khác. Chỉ chạy một worker."
        : "Không thể dùng Telegram. Kiểm tra token, quyền chat riêng và kết nối.",
    );
  else
    console.error(
      "Không khởi động được worker. Kiểm tra kết nối DB, tài khoản và migration 000500.",
    );
  process.exitCode = 1;
});
