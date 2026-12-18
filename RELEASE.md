# Nghiệm thu Second Brain — bản dùng thử riêng

**Đạt trên máy cục bộ với dữ liệu thử. Chưa xác minh môi trường Supabase thật hoặc độ chính xác của AI thật.** Không dùng bản demo để lưu thông tin cần giữ. Không phát hành công khai.

## Môi trường và cách chạy lại

Windows x64, Node.js 24, PostgreSQL 17 nhúng, Chromium. Thực hiện theo [README](README.md#kiểm-thử-và-bản-dựng) trong thư mục mới với lockfile. Mỗi bộ kiểm thử tích hợp, trình duyệt và phục hồi dùng cụm mới từ bốn migration. Hai danh tính thử, phần giao diện Auth/Storage của Supabase được thay bằng phiên thử và kho tệp cục bộ; PostgreSQL, chính sách từng hàng, ràng buộc và giao dịch chạy thật. Các ca ngày giờ dùng 15/03/2027 tại Việt Nam, trình duyệt đặt ở múi giờ New York để phát hiện lỗi chuyển ngày.

| Kiểm tra | Kết quả | Bằng chứng có thể chạy lại |
| --- | --- | --- |
| Cài đặt, lint, kiểu, bản dựng | Đạt | `npm ci`, `npm run lint`, `npm run typecheck`, `npm run build` |
| Đơn vị | Đạt · 46/46 | `npm test` · [tests/unit](tests/unit) |
| Tích hợp | Đạt · 29/29 | `npm run test:integration` · [tests/integration](tests/integration) |
| Trình duyệt | Đạt · 5/5 | `npm run test:e2e` · [kịch bản Playwright](tests/e2e/app.spec.ts) trên bản build |
| Phục hồi độc lập | Đạt | `npm run test:restore -- --keep` · xem bằng chứng bên dưới |

## K01–K12

“Đạt” trong bảng chỉ áp dụng cho môi trường trên. Xem [tiêu chí gốc](SECOND_BRAIN_PLAN.md) và các ca thử tương ứng.

| Mã | Trạng thái | Đã kiểm tra |
| --- | --- | --- |
| K01 | Đạt cục bộ | Hai tài khoản, người chưa đăng nhập, đăng xuất và tab cũ. Kiểm tra đọc, ghi, đổi chủ, tìm kiếm, liên kết và truy cập ảnh qua API và quyền DB trong bộ workspace, notes, images. |
| K02 | Đạt | Ngắt mạng lúc lưu, thử lại, phản hồi chậm, lưu thành công nhưng tải lại danh sách thất bại. Không ghi thêm phiên bản khi chỉ thử lại lần đọc. |
| K03 | Đạt | Hai tab giữ “Máy A” và “Máy B” để so sánh; kiểm tra nạp bản mới và ghi đè theo phiên bản. |
| K04 | Đạt | Tìm `du an`, `quyet dinh`, `mau mau xanh`; đổi tên, xóa và phục hồi liên kết. Ca 1.000 ghi chú trả 20 kết quả ở trang đầu, giữ nguyên dấu ở đoạn trích. |
| K05 | Đạt | Giờ làm thủ công 09:00–10:00 chặn 09:45–10:15, cho phép 10:00–10:30; gỡ giờ vẫn mở được nguồn của việc. |
| K06 | Đạt | Hẹn 00:15 hôm sau xuất hiện đúng một lần trên lịch ngày và tuần tại 360 px. |
| K07 | Đạt với ảnh mẫu | Sao Mai: một ghi chú, một việc hạn 12:00 và hẹn 14:00. Xem trước 10:00–11:00, sau đó 10:30–11:30 để nhường cuộc gọi. Kiểm tra lịch cả trước và sau khi duyệt. |
| K08 | Đạt | Không dời giờ đã khóa. Yêu cầu cạnh tranh, gửi lại, bản xem trước cũ và lỗi giữa giao dịch được kiểm tra ở bộ planner. |
| K09 | Đạt với mô phỏng | AI tắt hoặc thiếu cấu hình, từ chối, lỗi mạng, quá hạn, hết lượt, kết quả sai. Ảnh đã lưu vẫn đọc được. Không có yêu cầu AI thật. |
| K10 | Đạt với mô phỏng | Tải lại và hủy sửa nháp, tìm trước/sau khi duyệt, mất phản hồi sau khi ghi, hai tab xác nhận và gửi lại cùng yêu cầu. Không tạo thêm việc hoặc hẹn. |
| K11 | Đạt | Dán và hủy xem trước; tệp sát 5 MiB, quá giới hạn; xóa mềm, phục hồi, xóa hẳn, thử lại khi dọn tệp lỗi. Việc và lịch riêng được giữ lại. |
| K12 | Đạt | Mở ZIP theo từng tài khoản, đối chiếu manifest, Markdown có dấu, JSON, liên kết, ảnh và nội dung không được xuất. |

## Bộ ca bổ sung

- **Đạt — S01–S12** trong [planner.test.ts](tests/unit/planner.test.ts): tìm khoảng liên tục, hạn và ưu tiên, nghỉ trưa, mốc 15 phút, dời giờ, khóa, quá hạn, kín lịch. Có kiểm tra phạm vi 7 ngày, giờ đang diễn ra và thứ tự đầu vào.
- **Đạt — 6 câu nhập nhanh** trong [calendar.test.ts](tests/unit/calendar.test.ts): họp với An, gọi Lan, hạn báo cáo, thiếu giờ, ngày không tồn tại và câu ghi chú. Có thêm cuối tháng, giao năm, năm nhuận và nửa đêm.
- **Đạt với mô phỏng — 10 ảnh** trong [bộ ảnh tổng hợp](tests/fixtures/images) và [images.test.ts](tests/unit/images.test.ts): Sao Mai, ba việc, hai ngày, thiếu ngày gốc, số mờ, xoay ảnh, sơ đồ, không chữ, chỉ dẫn trong ảnh, ảnh trùng. Kết quả cố định kiểm tra luồng duyệt, không đo khả năng nhận chữ của mô hình.
- **Đạt cục bộ** — kiểm tra màn hình 360 và 1280 px, phím tắt tìm kiếm, ghi nhanh, đóng hộp thoại; nhắc 13:50 cho lịch 14:00, không nhắc lại sau khi xem và đặt lại khi dời. Chỉ nhắc khi ứng dụng đang mở.

## Sao lưu và điều kiện dùng thật

Mẫu thử đã dừng PostgreSQL, sao chép cơ sở dữ liệu cùng tệp, khởi động bản phục hồi riêng và đọc lại ghi chú “Thử phục hồi”. Ảnh PNG khớp cả 114 byte; SHA-256 `a682364748ae0c195f84fa1200cc7c58f25ea971cf201bd4ad5a1f1a0d798326`. Báo cáo tại máy thử: `.local/restore-lH2Pox/result.json`, cạnh `db/` và `files/`. Không đưa thư mục này vào Git. Chạy lại với `--keep` để có thư mục mới. ZIP chỉ để đọc, không thay thế sao lưu hệ thống.

**Chưa kiểm tra** — Supabase Auth, làm mới phiên, Storage và khôi phục trên dự án riêng; OpenAI với model và hạn mức thật; camera, thao tác một tay trên điện thoại vật lý; giới hạn proxy, HTTPS, tải thực, chi phí và sử dụng nhiều ngày. Không có khóa dịch vụ trong bộ thử. Chưa đủ bằng chứng để dùng dữ liệu cá nhân thật.

Trước khi dùng thật, làm theo [hướng dẫn cài đặt, sao lưu và quay lại](README.md). Dùng hai tài khoản thử trên dự án riêng, tắt đăng ký công khai và AI. Chạy lại K01–K12 với ảnh tổng hợp, kiểm tra log và quyền kho ảnh, giới hạn tải, sao lưu cả DB lẫn tệp và thử phục hồi. Chỉ khi sẵn sàng mới thử phân tích thật bằng ảnh không nhạy cảm; so từng ngày, giờ, thời lượng và căn cứ trước khi cho phép sử dụng.
