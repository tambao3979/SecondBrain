# Tiến độ Second Brain

## Bước vừa làm

P15 — **đạt bản thử cục bộ**, chưa xác minh dịch vụ thật. Hai tài liệu gốc được giữ nguyên. Xem [nghiệm thu và giới hạn](RELEASE.md) và [cách chạy](README.md).

| Mốc | Đã có | Phạm vi kiểm chứng |
| --- | --- | --- |
| P01–P03 | Bốn màn hình, phiên, phân quyền, ghi nhanh, Markdown, tự lưu và xử lý xung đột | Hai tài khoản thử, PostgreSQL thật; chưa xác minh Supabase Auth |
| P04–P06 | Tìm tiếng Việt, thẻ, liên kết hai chiều, việc có nguồn và lịch thủ công | Tìm trên 1.000 ghi chú, chặn trùng giờ, múi giờ Việt Nam |
| P07–P09 | Xếp hôm nay hoặc 7 ngày, khóa giờ, duyệt cả phương án, nhắc trong ứng dụng | S01–S12, đồng hồ kiểm thử, yêu cầu đồng thời và hoàn tác khi lỗi |
| P10–P12 | Tải ảnh, phân tích, sửa và duyệt từng phần, truy ngược nguồn | Kho tệp cục bộ và 10 mẫu mô phỏng; chưa xác minh Storage hoặc OpenAI thật |
| P13–P15 | Nhập nhanh, ZIP, thùng rác, phục hồi, bản dựng và hướng dẫn vận hành | Sáu mẫu câu, ZIP theo chủ, phục hồi riêng DB và tệp thử |

Mã chính: [giao diện](src/features), [quy tắc nghiệp vụ](src/domain), [API](src/app/api), [xử lý máy chủ](src/server), [4 migration theo thứ tự tên](supabase/migrations). Khởi tạo thử bằng [scripts/demo.mjs](scripts/demo.mjs).

- Đạt: `npm run lint`, `npm run typecheck`, `npm test` (46), `npm run test:integration` (29), `npm run build`, `npm run test:e2e` (5), `npm run test:restore -- --keep`.
- Thử tay: `npm ci` rồi `npm run demo`. Chọn **An** để xem dữ liệu mẫu hoặc **Bình** để làm bài Sao Mai với [ảnh 01](tests/fixtures/images/01.png). Đồng hồ demo cố định, dừng máy chủ sẽ mất dữ liệu thử.
- **Bước tiếp theo duy nhất:** kiểm tra K01 với hai tài khoản trên dự án Supabase thử riêng, AI tắt, trước khi đưa dữ liệu cá nhân vào hệ thống. Đây là phần phân quyền và lưu tệp chưa được chứng minh qua dịch vụ thật.
