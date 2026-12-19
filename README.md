# Second Brain cá nhân

Ứng dụng web tiếng Việt để lưu ghi chú, nối nguồn, tạo việc, đặt lịch và duyệt đề xuất từ ảnh. Hạn của việc không phải cuộc hẹn. Xếp lịch chỉ ghi các thay đổi khi bấm **Áp dụng**. Tuần bắt đầu thứ Hai, hiển thị theo giờ Việt Nam.

## Dùng thử trên máy, không cần khóa hay Docker

Dùng Node.js 24 và npm, tài khoản hệ điều hành thông thường (không chạy PostgreSQL bằng root). Trong thư mục có package.json:

```sh
npm ci
npm run demo
```

Mở http://127.0.0.1:3000. Chờ Next.js biên dịch lần đầu. **An** có lịch, ghi chú và việc mẫu. **Bình** chỉ có cuộc họp 09:00, thích hợp để thử từ ảnh. Dùng trình duyệt khác hoặc cửa sổ riêng tư để thử song song hai tài khoản. Dừng bằng Ctrl+C. Nếu cần đổi cổng, đặt biến PORT trước khi chạy.

**Demo không phải nơi lưu dữ liệu thật.** Chỉ lắng nghe trên máy cục bộ, ai truy cập được đều có thể chọn tài khoản mẫu. PostgreSQL 17 và tệp ảnh nằm trong thư mục tạm, tồn tại qua tải lại trang nhưng không được giữ giữa các lần chạy. Đồng hồ cố định ở 08:10 ngày 15/03/2027. Phân tích mô phỏng, không gửi ảnh ra ngoài. Không chia sẻ cổng demo hoặc chuyển tiếp qua proxy.

Nếu đã có bản xem trước chạy ở cổng 3000, mở luôn địa chỉ trên thay vì chạy thêm máy chủ. Để chạy bản demo khác trong PowerShell: `$env:PORT='3001'; npm run demo`, rồi mở http://127.0.0.1:3001. Dùng `Remove-Item Env:PORT` để trả về cổng mặc định trong phiên PowerShell đó.

### Thử quy trình Sao Mai

1. Mở **Bình → Cài đặt** (điện thoại: chạm ảnh đại diện). Chọn **Bật phân tích ảnh → Lưu cài đặt**.
2. **Hôm nay → Thêm ảnh**, chọn [01.png](tests/fixtures/images/01.png) rồi **Lưu ảnh → Phân tích ảnh**. Thử đóng và mở lại từ **Hộp thư**. Bản nháp chưa tạo việc, lịch hay kết quả tìm kiếm.
3. Đọc lại nội dung, chọn việc **Chuẩn bị slide** và sự kiện **Họp demo**, bấm **Xác nhận**. Việc có hạn 12:00 nhưng chưa có giờ làm. Mở **Xếp lịch → Xem trước** rồi duyệt 10:00–11:00.
4. Thêm sự kiện **Cuộc gọi** 10:00–10:30 cùng ngày. Bấm **Thử xếp lại → Xem trước**. Chỉ sau khi bấm **Áp dụng**, giờ làm mới dời sang 10:30–11:30. Hạn vẫn là 12:00.
5. Nhấn Ctrl/Cmd + K, gõ `mau mau xanh`, mở ghi chú để xem ảnh và các mục đã liên kết. Thử lại ảnh 10 để kiểm tra báo trùng. Các tệp 01–10 là ảnh thử tổng hợp; ảnh lạ trong chế độ mô phỏng nhận nội dung Sao Mai, không phải OCR.

**Ghi nhanh**: Ctrl/Cmd + Enter để lưu. Khi soạn, gõ `[[` và chọn đúng trang. Bôi đen đoạn văn để tạo việc hoặc sự kiện. **Nhập nhanh** hiểu các mẫu như “Họp với An mai 9h-10h”, “Viết báo cáo 45p hạn mai 16h”. Xem và chỉnh lại biểu mẫu trước khi lưu.

### Dashboard lịch tháng

Màn hình **Lịch** mở mặc định ở chế độ **Tháng**. Dashboard hiển thị lưới toàn tháng, sự kiện và giờ làm đã xếp theo từng ngày, số việc đang mở, ngày bận nhất, việc quá hạn và việc chưa xếp. Bấm một ngày để chuyển sang lịch ngày; dùng **Ngày** hoặc **Tuần** để xem chi tiết theo giờ. Dùng mũi tên tháng để chuyển tháng; dữ liệu chỉ tính các mục chưa hủy và hiển thị theo giờ Việt Nam.

### Khi đổi thiết bị hoặc mất mạng

- Nhấn **Đồng bộ ngay** cạnh chuông để lấy thay đổi từ Telegram hoặc thiết bị khác. Web cũng cập nhật mỗi phút khi tab hiện, khi quay lại tab và khi có mạng trở lại. Đồng bộ danh sách không thay thế thao tác **Thử lại** ở bản đang sửa.
- Đợi **Đã lưu** trước khi đóng. Nếu lỡ tải lại, khi có mạng hãy dùng **Xem bản nháp** cho Ghi nhanh hoặc mở lại đúng ghi chú trong cùng tab. **Khôi phục bản nháp** đưa nội dung trở lại trình soạn; Ghi nhanh cần bấm lưu, ghi chú đang sửa tiếp tục tự lưu. Khi có xung đột, so sánh với bản máy chủ và chọn **Lưu bản sao** để giữ cả hai. Bỏ nháp không thu hồi yêu cầu đã gửi.
- Bản nháp văn bản nằm trong `sessionStorage` của tab theo tài khoản, không phải bản sao lưu hay chế độ chạy ngoại tuyến. Không lưu tệp. Nếu trình duyệt chặn lưu trữ hoặc hết chỗ, sao chép nội dung trước khi tải lại. Đăng xuất xóa nháp của ứng dụng trong tab đó. Tránh máy dùng chung, không dựa vào khả năng khôi phục sau khi đóng tab.

### Dọn Hộp thư

- Dùng **Lọc đặc điểm** (chưa gắn thẻ, đã ghim, có liên kết nguồn, có ảnh) cùng bộ lọc thẻ hoặc tìm kiếm. Bấm **Chọn nhiều**, chọn từng ghi chú hoặc cả trang (tối đa 20) rồi **Xem trước**. Có thể chuyển vào kho hoặc về Hộp thư, ghim/bỏ ghim, thêm/gỡ một thẻ. Chỉ các ghi chú có thay đổi mới được lưu. Nếu một mục cần sửa đã đổi phiên bản, cả lượt bị từ chối.
- **Hoàn tác** ngay trong bảng kết quả trước khi đóng. Nếu người khác vừa sửa một mục, hệ thống sẽ không ghi đè. Khi mất phản hồi, chọn **Thử lại** trong cùng bảng để kiểm tra đúng lượt vừa gửi.
- Dùng tài khoản demo **An** để thử: bấm thông báo **đề xuất Telegram chờ duyệt** trong Hôm nay, đọc đề xuất mẫu và chọn **Xác nhận** hoặc **Bỏ qua**. Không có kết nối Telegram thật trong demo.
- Nếu mất phản hồi khi duyệt, **Thử lại xác nhận** hoặc **Thử lại bỏ qua** gửi lại đúng quyết định vừa chọn. **Tải lại đề xuất** chỉ đọc danh sách, không ghi thêm. Nếu đã thấy **Đã xử lý** thì chỉ cần tải lại danh sách.

## Triển khai production trên Railway

Railway cần **hai service** từ repository này:

1. **Web**: dùng `railway.json`, build bằng `npm ci && npm run build`, chạy `npm run start`, health check `/api/health`.
2. **Telegram worker**: service thứ hai dùng cùng commit, Start Command `npm run telegram`. Không chạy worker trong web service; Railway restart policy phải giữ worker chạy liên tục.

Trong Railway, tạo project từ GitHub repository `tambao3979/SecondBrain`, chọn branch `supabase`, rồi tạo service Web. Thêm service Worker từ cùng repository và đặt Start Command `npm run telegram`. Khai báo các biến môi trường production trong **cả hai service**; `TELEGRAM_*`, `SECOND_BRAIN_USER_ID`, `AUTO_TAG_ENABLED` và `AGY_*` chỉ cần ở Worker. Không dùng `npm run demo`.

Bắt buộc cấu hình ở Web: `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `APP_ORIGIN` (domain Railway/custom domain đầy đủ, không có `/` cuối), `VISION_MODE=off` hoặc `live`, và các biến OpenAI nếu bật live. Bắt buộc cấu hình ở Worker: cùng `DATABASE_URL`, `SUPABASE_*`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_ALLOWED_USER_ID`, `SECOND_BRAIN_USER_ID`, `TELEGRAM_MORNING_TIME`, `TELEGRAM_REMINDERS_ENABLED`; AGY chỉ bật sau khi đã đăng nhập AGY trong môi trường worker.

Không đưa secret vào GitHub, `NEXT_PUBLIC_*`, log hoặc chat. Chạy migrations `000100` → `000500` một lần trên đúng Supabase production, kiểm tra Auth/Storage riêng tư, sao lưu trước khi chạy. Sau deploy, mở `/api/health`, đăng nhập bằng tài khoản Auth đã cấp, kiểm tra ghi chú/lịch, rồi gửi `/start` và `/today` cho bot. Railway CLI không được cài trong workspace này; bước tạo project, cấp secret và chọn domain cần thực hiện trong Railway dashboard.

## Dữ liệu lưu lâu dài: môi trường Supabase riêng

Dùng **dự án Supabase thử trống**, tách biệt dữ liệu thật. Dùng PostgreSQL 17, có Auth, Storage và quyền tạo btree_gist. Không chạy scripts/test-db.sql hoặc scripts/seed.sql trên Supabase. Sao lưu trước mọi thay đổi lược đồ. Không đưa khóa, mật khẩu hoặc URL kết nối vào chat, mã nguồn, lịch sử shell hay biến NEXT_PUBLIC_*.

1. Trong Supabase Auth, bật email/mật khẩu, tắt đăng ký tự do. Tạo và xác nhận hai người dùng thử qua quản trị. Chỉ cấp tài khoản cho người được phép. Ứng dụng không mở đăng ký.
2. Dùng tài khoản quản trị dự án thử chạy **một lần** các tệp trong [supabase/migrations](supabase/migrations) theo thứ tự 000100 → 000200 → 000300 → 000400 → 000500 (SQL Editor, từng tệp). Cần schema auth, storage có sẵn. Không dùng lại bucket images của hệ thống khác. Kiểm tra bucket **images** riêng tư và không có chính sách khác cho phép truy cập ngoài ứng dụng.
3. Dùng psql với kết nối quản trị bảo mật vào đúng DB thử. Cấp mật khẩu riêng mạnh cho vai trò máy chủ bằng lệnh tương tác `\password brain_server`, sau đó `ALTER ROLE brain_server LOGIN;`. Không cấp BYPASSRLS, quyền chủ sở hữu hay quyền postgres cho tài khoản ứng dụng. Xác minh kết nối bằng vai trò này. Tài khoản brain_app không đăng nhập trực tiếp.
4. Sao chép [.env.example](.env.example) thành `.env.local`, điền các biến dưới đây. Khởi động lại máy chủ sau khi sửa. Không đặt DEMO_DIR, DEMO_PASSWORD, DEMO_NOW. Chạy `npm run dev`, mở http://127.0.0.1:3000. Lệnh này **không** khởi tạo cơ sở dữ liệu hay tự bật demo.

| Biến | Cấu hình máy chủ |
| --- | --- |
| DATABASE_URL | PostgreSQL URI của brain_server, mật khẩu mã hóa URL; direct hoặc session pooler. Dùng TLS xác minh chứng chỉ khi kết nối từ xa. Không dùng tài khoản quản trị. |
| SUPABASE_URL | URL API dự án thử; phải cùng dự án với PostgreSQL. |
| SUPABASE_ANON_KEY | Khóa anon của dự án cho Supabase Auth. |
| SUPABASE_SERVICE_ROLE_KEY | Khóa JWT service_role phía máy chủ để đọc/ghi Storage. Bảo vệ như mật khẩu quản trị. |
| APP_ORIGIN | URL gốc đúng giao thức, tên miền và cổng, không có dấu / ở cuối. Bắt buộc sau reverse proxy. |
| VISION_MODE | off mặc định, mock để thử UI, live để dùng OpenAI khi được cho phép. |
| OPENAI_MODEL, OPENAI_API_KEY | Chỉ cần cho live. Chọn model hỗ trợ ảnh và Structured Outputs qua Responses API. |

Ảnh JPEG, PNG hoặc WebP tĩnh, một tệp/lượt, tối đa 5 MiB, 24 triệu điểm ảnh. Máy chủ kiểm tra định dạng, tự xoay và mã hóa lại để loại siêu dữ liệu. Ảnh lưu có thể không giống từng byte của tệp gốc. Bật live cần cả cấu hình máy chủ, quyền trong Cài đặt và thao tác **Phân tích ảnh**. Chỉ gửi ảnh đang chọn, không gửi kho ghi chú; giới hạn 10 lượt/tài khoản/ngày theo giờ Việt Nam, gồm cả lượt lỗi sau khi bắt đầu. Chỉ thử ảnh không nhạy cảm trước, kiểm lại số và giờ bằng mắt. Muốn tắt: đặt VISION_MODE=off rồi khởi động lại.

## Nhắn Telegram vào Second Brain

Bot cá nhân, một tài khoản Telegram ↔ một tài khoản Second Brain. Dùng Node.js 24 và `npm ci` ở thư mục dự án. Cần kết nối Internet và PostgreSQL lưu lâu dài như trên; không dùng `npm run demo`. Nếu đã chạy đến 000400, sao lưu rồi chỉ chạy [000500](supabase/migrations/20261219000500_telegram.sql) một lần trên đúng Supabase. Bot dùng [long polling](https://core.telegram.org/bots/api#getupdates), không cần mở cổng và không cần chạy web liên tục.

1. Tạo bot mới riêng bằng `/newbot` với [BotFather](https://t.me/BotFather). Không dùng chung với webhook hay worker khác. Điền `TELEGRAM_BOT_TOKEN` trong `.env.local` theo [.env.example](.env.example); không chép đè cấu hình đang có, không gửi token qua chat. Dừng worker trước khi ghép nối.
2. Chạy `npm run telegram:id`, gửi đúng `/id MÃ` hiện trong terminal cho bot **bằng chat riêng**. Điền `TELEGRAM_ALLOWED_USER_ID` nhận được ở terminal. Chỉ ghép nối lúc khởi tạo vì lệnh này bỏ qua tin nhắn trước đó. Không dùng tên tài khoản hay ID nhóm.
3. Trong Supabase → Authentication → Users, đối chiếu đúng email rồi chép UUID vào `SECOND_BRAIN_USER_ID`. Kiểm tra kỹ: bot có thể đọc và gửi dữ liệu tài khoản đó tới ID Telegram đã chọn mà không cần đăng nhập web. Bảo vệ máy, bản sao, `.env.local` và tài khoản Telegram. Tin nhắn bot không phải Secret Chat.
4. Muốn tự tóm tắt, gắn thẻ, liên kết và hỏi đáp: cài [Antigravity CLI](https://antigravity.google/docs/cli/headless), chạy `agy` đăng nhập một lần dưới đúng tài khoản hệ điều hành chạy worker. `agy --help` phải có `--settings`, `--input-format`, `--disable-slash-commands` và `--json-schema`. Đặt `AUTO_TAG_ENABLED=true`. Dùng `AGY_COMMAND=agy` hoặc đường dẫn tuyệt đối đến chương trình, không thêm tham số. Nên dùng tài khoản riêng không cài hook hay plugin. Không bật tự động cấp quyền. Mỗi lượt gửi cho AGY nội dung mới kèm tối đa 60 thẻ và 8 tiêu đề, hoặc câu hỏi cùng tối đa 5 trích đoạn. Cân nhắc lịch sử của CLI, chi phí và dữ liệu nhạy cảm trước khi bật. Nếu tắt hoặc AGY lỗi, bot vẫn lưu văn bản vào Hộp thư; `/hoi` trả trích đoạn liên quan.
5. Đặt `TELEGRAM_MORNING_TIME=07:00` hoặc để trống để tắt. Chạy `npm run telegram:check` để kiểm tra biến cục bộ (không kiểm tra đăng nhập hay DB), sau đó `npm run telegram`. Khởi động lại sau khi đổi cấu hình. Nhắn `/start`, thử `Nghiên cứu thiết kế Sao Mai`, `/tim Sao Mai`, rồi `/lich Họp mai 9h-10h` và chọn **Bỏ qua**. Kiểm tra kết quả trên web bằng đúng tài khoản. Dừng bằng Ctrl+C.

Trên Windows, để tự chạy khi đăng nhập: tạo tác vụ trong Task Scheduler dưới tài khoản đã đăng nhập AGY, chọn **At log on**, Program `cmd.exe`, Arguments `/d /c npm run telegram`, Start in là thư mục chứa `package.json`. Chọn không chạy phiên thứ hai. Khi máy ngủ/tắt, worker không hoạt động; Telegram chỉ giữ cập nhật chưa nhận tối đa 24 giờ. Báo cáo gửi một lần trong buổi sáng từ giờ đã chọn đến trước 12:00 giờ Việt Nam, không gửi bù sau trưa. Nếu mạng đứt đúng lúc xác nhận giao tin, thông báo có thể lặp; một cập nhật không tạo thêm ghi chú hoặc việc khi được xử lý lại.

| Gửi cho bot | Kết quả |
| --- | --- |
| Văn bản, tin chuyển tiếp, `/luu …` | Giữ nội dung, gửi tóm tắt và thẻ vào ghi chú khi bật AGY. Thiếu căn cứ thì vào Hộp thư. Bấm **Xem ghi chú** hoặc **Sửa thẻ** rồi gửi `/the …` theo hướng dẫn. |
| `/tim từ khóa`, `/inbox`, `/tags` | Tìm không phân biệt dấu, xem 8 kết quả đầu hoặc 40 thẻ phổ biến. |
| `/hoi Dự án Sao Mai đã quyết định gì?` | Tổng hợp có nguồn, bấm để đọc lại. Kiểm tra trích đoạn vì AI có thể hiểu sai. |
| `/task Báo cáo 45p hạn mai 15h`, `/lich Họp mai 9h`, `/today` | Việc không có hạn vẫn được phép. Lịch thiếu giờ kết thúc đề xuất 60 phút. Giờ Việt Nam, tính “mai” theo lúc gửi. Chỉ ghi việc/lịch hoặc thay thẻ sau **Xác nhận**; nháp hết hạn sau 24 giờ. |
| `/choduyet` | Xem lại đề xuất việc, lịch, thay thẻ sắp hết hạn trước; chọn từng mục để xem chi tiết. Cũng có thể duyệt từ **Hộp thư** trên web. Hai nơi dùng chung một lần xác nhận; lịch trùng giữ nguyên đề xuất. Khi nguồn đã đổi, bỏ qua và gửi lệnh mới. |
| `/trung`, `/goptag` | So sánh tối đa 400 ghi chú gần nhất hoặc 200 cách viết thẻ phổ biến. Chỉ đề xuất, không tự xóa hay gộp. |
| `/doc https://…` | Tải trang công khai HTTPS tĩnh, HTML hoặc chữ, không nén, tối đa 1 MiB và 50.000 ký tự. Lưu URL nguồn. Gửi URL thường chỉ lưu link. |
| PDF có chữ | Trích văn bản cục bộ, tối đa 10 MiB, 50 trang, 50.000 ký tự. Không OCR trang scan. |
| Tin thoại Telegram | Đặt `TELEGRAM_VOICE_ENABLED=true` và `OPENAI_API_KEY` để gửi Ogg Opus (10 phút, 10 MiB) tới [OpenAI](https://developers.openai.com/api/docs/guides/speech-to-text). PDF và thoại chỉ lưu văn bản, không giữ tệp gốc trong Second Brain. |
| Ảnh | Lưu vào Hộp thư theo giới hạn ảnh ở trên. Dùng `VISION_MODE=live`, khóa và model ảnh, bật phân tích trong Cài đặt rồi nhấn nút gửi ảnh cho OpenAI. Chế độ `mock` chỉ để thử. Nội dung ảnh là bản nháp đến khi duyệt; mở trên web để duyệt bản dài hoặc có quyết định, việc, lịch. |

### Nhắc trước cuộc hẹn và giờ làm trên Telegram

Tắt mặc định. Đặt `TELEGRAM_REMINDERS_ENABLED=true` trong `.env.local` của worker, chạy `npm run telegram:check` rồi khởi động lại `npm run telegram`. Trong **Cài đặt → Nhắc trước khi bắt đầu**, chọn số phút; nhập `0` để tắt cả nhắc web và Telegram. Báo cáo sáng có công tắc riêng. Lưu ý: tiêu đề và thời gian sẽ xuất hiện trong chat riêng và có thể trên màn hình khóa.

Worker kiểm tra mỗi 15 giây khi máy chạy, kể cả khi đóng web. Chỉ nhắc lịch sắp bắt đầu và khung làm việc còn mở, bỏ qua mục đã xem trên web, đã hủy hoặc đã bắt đầu. Dời giờ bắt đầu sẽ có lượt nhắc mới. Nếu Telegram báo quá nhiều yêu cầu, worker chờ rồi thử lại trong khoảng nhắc. Khi mất phản hồi hoặc worker dừng giữa lúc gửi, hệ thống ưu tiên tránh gửi trùng nên có thể bỏ lỡ tin. Không dùng làm báo thức duy nhất.

## Kiểm thử và bản dựng

Xem [kết quả nghiệm thu](RELEASE.md) và [tình trạng từng chặng](PROGRESS.md). Các kết quả cục bộ không thay thế phép thử trên dự án Supabase và dịch vụ đọc ảnh thật.

Chạy từ mã sạch sau npm ci. Các bộ tích hợp, phục hồi và trình duyệt tự dựng PostgreSQL và thư mục tệp mới, không chạy migration lên DATABASE_URL của người dùng. Không chạy đồng thời nhiều máy chủ trên cùng cổng. Playwright dùng cổng 3317 và cần bản build mới.

```sh
npx playwright install chromium
npm run lint
npm run typecheck
npm test
npm run test:integration
npm run test:restore
npm run build
npm run test:e2e
npm run preview
```

**preview** chạy bản build với dữ liệu tạm như demo. **npm start** dùng cấu hình Supabase riêng, không nạp mẫu. Đặt sau HTTPS riêng tư để cookie Secure hoạt động, chặn truy cập công khai, không cache trang hoặc API cá nhân. Đảm bảo proxy nhận >5 MiB gồm multipart, timeout đủ cho phân tích (máy chủ tối đa 90 giây), giới hạn tốc độ đăng nhập và hạn mức nhà cung cấp. Không thu nội dung, chuỗi tìm kiếm, URL có chữ ký, cookie hay token trong log; kiểm soát truy cập và mã hóa DB, tệp và sao lưu. Theo dõi tổng dung lượng ảnh, lượt, lỗi, độ trễ và chi phí. Trước khi mở cho người dùng, thử lại K01–K12 trong [kế hoạch](SECOND_BRAIN_PLAN.md), kiểm tra xóa/khôi phục, đăng xuất, cô lập tài khoản và đường dẫn ảnh. Xem [RELEASE.md](RELEASE.md) về giới hạn kiểm thử.

## Xuất, sao lưu và quay lại

- **Cài đặt → Xuất dữ liệu**: ZIP UTF-8 gồm manifest, notes/*.md (cả thùng rác), images/ cho ảnh sẵn sàng, tasks.json, calendar.json và links.json. Không có phiên, bí mật hay nháp AI. Không phải gói nhập hoặc bản phục hồi toàn hệ thống. Bảo quản riêng vì ZIP không mã hóa. Không xóa hẳn trước khi kiểm tra bản sao. Nếu xóa tệp lỗi, thử lại ở Thùng rác.
- **Diễn tập cục bộ**: `npm run test:restore` tạo ghi chú có dấu và ảnh giả, dừng DB sạch, sao chép DB và tệp sang bản chụp, phục hồi vào thư mục khác, mở lại PostgreSQL, đối chiếu ghi chú và từng byte ảnh. Xóa thư mục thử sau khi kết thúc. Không sao chép thư mục dữ liệu của PostgreSQL đang chạy.
- **Giữ bản sao thử để xem**: chạy `npm run test:restore -- --keep`. Mỗi lần tạo một thư mục mới `.local/restore-…/` gồm `db/`, `files/` và `result.json` (tiêu đề đã phục hồi, đường dẫn ảnh PNG, SHA-256 và số byte khớp). Chỉ tạo báo cáo sau khi đọc được dữ liệu từ bản phục hồi riêng. Không dùng cụm thử này thay cho dự án thật; không chia sẻ hoặc đưa bản sao vào Git.
- **Hệ thống riêng**: tạm dừng ghi và chờ lượt phân tích/tải ảnh hoàn tất. Ghi lại commit, phiên bản PostgreSQL, migration và cấu hình quyền. Tạo backup nhất quán theo [hướng dẫn Supabase](https://supabase.com/docs/guides/platform/backups), bảo đảm có dữ liệu Auth và ID, bảng, RLS, vai trò, extension. Backup DB không chứa nội dung tệp Storage: sao chép riêng toàn bộ object bucket images theo đúng đường dẫn, kiểm kê SHA-256 và số lượng. Mã hóa, giới hạn truy cập và lưu bản sao độc lập. Tách khóa khỏi bản sao.
- **Thử phục hồi** trên dự án cô lập, AI tắt, không nối dịch vụ thật: phục hồi DB theo nhà cung cấp, xác minh vai trò và chính sách, vô hiệu hóa phiên cũ, phục hồi tệp cùng đường dẫn bằng Storage API. Đối chiếu kiểm kê, mã băm, mẫu ghi chú, liên kết và ảnh qua đúng hai tài khoản; chạy kiểm tra quyền trước khi chuyển lưu lượng.
- **Quay lại**: chặn ghi, sao lưu trạng thái gặp lỗi, quay về bản build của mốc Git tương thích. Nếu lược đồ không tương thích, phục hồi bộ DB và tệp trước thay đổi sang môi trường riêng, đối chiếu các ghi phát sinh rồi mới chuyển kết nối. Không reset DB thật. Nếu AI lỗi, tắt AI; nếu xếp lịch lỗi, không duyệt đề xuất và dùng lịch thủ công.
