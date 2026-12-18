# Second Brain — 15 prompt triển khai từng bước

**Bắt đầu trong 5 phút** · Tạo thư mục dự án, đặt tệp này cạnh `SECOND_BRAIN_PLAN.md`, mở cả thư mục trong công cụ lập trình có AI. Sao chép prompt P01 vào cuộc trò chuyện mới. Khi chạy được giao diện và kiểm tra xong, chuyển đến P02. Nếu bạn đã có dự án, tạo nhánh làm việc trước và giữ nguyên mã hiện có.

**Chuẩn bị theo từng mốc**

- P01 cần công cụ lập trình, Git, Node.js tương thích với phiên bản Next.js đã chọn và npm. Nếu thư mục mới có hai tệp Markdown khiến công cụ tạo dự án báo lỗi, khởi tạo trong thư mục tạm rồi hợp nhất các tệp an toàn.
- P02 cần Supabase chạy cục bộ hoặc dự án thử riêng. Lưu cấu hình trong tệp môi trường cục bộ đã được Git bỏ qua. Dùng hai tài khoản thử để kiểm tra quyền.
- P11 mới cần cấu hình dịch vụ phân tích ảnh thật. Có thể hoàn tất giao diện duyệt ảnh với mẫu Sao Mai trước. P15 ghi rõ giới hạn nếu chưa thử dịch vụ thật.

**Khi đổi phiên chat**, dùng câu này rồi dán prompt của bước muốn làm.

```text
Đọc SECOND_BRAIN_PLAN.md, mục tương ứng trong VIBE_CODING.md và PROGRESS.md nếu có.
Kiểm tra mã hiện có và trạng thái Git. Làm đúng một bước tôi giao trong phiên này.
Bắt đầu bằng kế hoạch ngắn rồi triển khai và chạy kiểm thử. Giữ nguyên phần ngoài phạm vi.
Không đưa khóa thật vào mã, không xóa dữ liệu thật, không tự triển khai ra môi trường công khai.
Báo những tệp đã sửa, các lệnh đã chạy, kết quả thực tế, cách tôi thử bằng tay và phần còn thiếu.
Cập nhật PROGRESS.md, ghi rõ những gì dùng dữ liệu giả hoặc chưa kiểm chứng. Dừng ở cuối bước.
```

**Nguyên tắc hoàn thành** · Đánh dấu `[x]` sau khi tự thử, giữ một mốc Git có thể quay lại. Nếu bước quá dài, tách thành phần dữ liệu, phần giao diện rồi kiểm thử tích hợp. Nếu chưa đủ điều kiện kiểm thử, ghi **Chưa xác minh** thay vì đoán kết quả. Thời lượng là ước lượng công sức của bạn, không phải thời gian chờ AI trả lời.

| Chặng | Đích đến | Bắt đầu | Kết thúc |
| --- | --- | --- | --- |
| 1 | Lưu được ghi chú cá nhân | P01 | P03 |
| 2 | Biến kiến thức thành việc và cuộc hẹn | P04 | P06 |
| 3 | Tìm và sắp xếp giờ làm | P07 | P09 |
| 4 | Đưa ảnh vào kho kiến thức | P10 | P12 |
| 5 | Hoàn thiện và dùng thử riêng tư | P13 | P15 |

## Chặng 1 · Một cuốn sổ dùng được

### P01 · Dựng giao diện có thể thao tác · 2–3 giờ

```text
Đọc SECOND_BRAIN_PLAN.md mục 1–5 và P01 trong VIBE_CODING.md. Chỉ thực hiện P01.
Xem nội dung thư mục trước khi thay đổi. Nếu chưa có mã, tạo dự án Next.js App Router,
TypeScript strict, Tailwind CSS, dùng npm và khóa phiên bản bằng lockfile. Giữ hai tệp kế hoạch.
Nếu đã có dự án, tận dụng cấu trúc, trình quản lý gói và quy ước đang dùng.
Tạo bốn màn hình tiếng Việt, thanh điều hướng, nút + ghi nhanh và khung chi tiết ghi chú.
Dùng dữ liệu giả Sao Mai, có nhãn Demo, tách khỏi UI bằng một lớp truy cập dữ liệu nhỏ.
Cho phép thêm ghi chú trong bộ nhớ, mở lại và chuyển giữa các màn hình. Chỉ hiển thị thao tác đã làm được.
Đặt sẵn script dev, lint, typecheck, test, build. Viết README gồm cách chạy từ đầu,
.env.example không chứa bí mật và PROGRESS.md. Chạy kiểm tra, mở thử trang trên hai kích thước.
Báo đường dẫn chạy cục bộ, những gì còn là dữ liệu giả và cách kiểm tra. Dừng sau P01.
```

- [ ] Màn hình 360 px và 1280 px đều dùng được, không tràn ngang. Tạo ghi chú “Ý tưởng Sao Mai”, mở lại được trong phiên. Giao diện nói rõ dữ liệu demo sẽ mất khi tải lại.

### P02 · Đăng nhập và tách dữ liệu · 3–5 giờ

```text
Làm P02 theo mục 5 của kế hoạch. Cấu hình Supabase Auth bằng email và mật khẩu cho môi trường thử,
đăng nhập, đăng xuất, bảo vệ trang riêng và xác thực từng yêu cầu máy chủ.
Viết migration cho profiles và notes, tạo hồ sơ mặc định theo mục 6, chính sách RLS đủ đọc,
thêm, sửa, xóa. Lấy user_id từ phiên. Dữ liệu demo chỉ chạy khi bật rõ chế độ demo ở local.
Tạo kiểm thử tích hợp dùng hai người A và B cùng một phiên ẩn danh. Thử đọc bằng ID,
ghi hộ user_id khác và thay chủ qua cập nhật. Viết hướng dẫn khởi tạo database thử.
Nếu thiếu cấu hình, liệt kê đúng tên biến và cách cấu hình cục bộ. Không yêu cầu gửi khóa vào chat.
```

- [ ] Đăng xuất xong không xem được trang riêng qua URL. A và B không đọc hay sửa được dữ liệu nhau khi gọi trực tiếp. Có bằng chứng từ cơ sở dữ liệu thử.

### P03 · Ghi nhanh và tự lưu · 4–6 giờ

```text
Làm P03 theo mục 3.1, 5.2 và 5.3. Thay ghi chú demo bằng dữ liệu của phiên đăng nhập.
Làm ghi nhanh, danh sách Hộp thư, trình soạn thảo Markdown có xem trước an toàn, sửa tên,
ghim, chuyển vào kho, đưa vào thùng rác và khôi phục. Tự lưu sau 700 ms, có trạng thái rõ.
Chỉ để một lần lưu đang chạy cho mỗi ghi chú. Khi gõ tiếp thì xếp lần lưu mới nhất tiếp sau.
Chặn ghi đè bằng version ở database, giữ văn bản cục bộ khi mất mạng hoặc xung đột.
Viết kiểm thử cho phản hồi chậm, gửi lại yêu cầu, hai tab cùng sửa, chuyển trang và khôi phục.
```

- [ ] Tạo một ghi chú, tải lại, ngắt mạng lúc sửa rồi kết nối lại. Nội dung cuối cùng còn nguyên. Hai tab sửa cùng lúc đều giữ được bản của mình để so sánh.

## Chặng 2 · Từ ghi chú đến hành động

### P04 · Tìm tiếng Việt và nối các ghi chú · 4–6 giờ

```text
Làm P04 theo mục 3.1. Thêm thẻ, URL nguồn, gợi ý trang khi gõ [[, liên kết bằng ID
và danh sách trang đang nhắc đến ghi chú. Đồng bộ note_links trong giao dịch lưu nội dung.
Thêm ô tìm với Ctrl/Cmd + K, bộ lọc thẻ và trạng thái, phân trang, đoạn trích có dấu.
Viết một hàm chuẩn hóa dùng chung cho câu tìm và dữ liệu được lập chỉ mục, xử lý Đ/đ,
dấu tiếng Việt và khoảng trắng. Kiểm thử hai ghi chú trùng tiêu đề, đổi tên, xóa liên kết,
xóa mềm, khôi phục, thẻ trùng và tìm bằng tài khoản khác. Đo thử trên 1.000 ghi chú giả.
```

- [ ] Tìm `du an` ra “Dự án”. Đổi tên trang “Quy chuẩn màu” vẫn mở đúng từ “Sao Mai”. Xóa liên kết thì dòng nhắc ngược biến mất.

### P05 · Tạo việc có nguồn và hạn · 3–5 giờ

```text
Làm P05. Tạo migration, RLS và API cho tasks theo mục 5. Cho thêm việc trực tiếp hoặc từ
đoạn văn bản đang chọn trong ghi chú. Điền tên, thời lượng mặc định 30 phút có thể sửa,
ưu tiên 1–3, hạn tùy chọn có ngày và giờ, trạng thái. Liên kết ngược về ghi chú.
Tạo các nhóm việc chưa xếp, quá hạn, đã hoàn thành. Cho sửa, hoàn thành, mở lại và hủy.
Kiểm tra thời lượng từ 15 đến 480 phút, bội số 15. Chưa tạo block lịch trong bước này.
Viết test chứng minh thêm hạn không tạo cuộc hẹn và việc nguồn không thể trỏ sang ghi chú của B.
```

- [ ] Từ dòng “Chuẩn bị slide” tạo một việc 60 phút hạn 12:00. Mở lại đúng ghi chú từ việc. Đổi hạn không sinh sự kiện.

### P06 · Lịch thủ công và chặn trùng giờ · 5–8 giờ

```text
Làm P06 theo mục 5 và 6.3. Viết migration calendar_entries, operations, RLS, khóa ngoại
cùng chủ, ràng buộc chống trùng khoảng giờ và block trùng việc còn hiệu lực.
Tạo lịch ngày, tuần bắt đầu thứ Hai và dạng danh sách trên điện thoại. Tạo, sửa, hủy cuộc hẹn
từ lịch hoặc ghi chú. Cho đặt giờ thủ công cho việc, sửa và gỡ block. Sửa thủ công mặc định khóa.
Lưu giờ tuyệt đối, hiển thị theo Asia/Ho_Chi_Minh. Kiểm tra thời lượng và hạn khi tạo hoặc dời.
Giải thích cụ thể khi bị trùng. Cập nhật xử lý hoàn thành, hủy và đổi thời lượng việc đã có lịch.
Kiểm thử hai yêu cầu đồng thời, giờ sát nhau, truy vấn qua nửa đêm và lịch khác tài khoản.
```

- [ ] 09:00–10:00 và 10:00–11:00 cùng tồn tại. 09:45–10:15 bị chặn. Dù hai tab cùng đặt một giờ, tối đa một lần ghi thành công. Hủy block không xóa việc.

## Chặng 3 · Tự xếp thời gian cho việc quan trọng

### P07 · Viết bộ xếp lịch bằng kiểm thử trước · 4–7 giờ

```text
Làm P07 theo mục 6. Chỉ viết hàm thuần planSchedule(input) và kiểm thử, chưa kết nối giao diện.
Tách hàm làm tròn giờ, trừ khoảng bận, sắp thứ tự, tìm chỗ, tạo thay đổi và nêu lý do.
Chuyển bộ ca thử ngay dưới prompt thành fixture. Viết test trước rồi mới triển khai.
Đồng hồ và múi giờ do đầu vào cung cấp. Không gọi AI, database hay đồng hồ hệ thống trong hàm.
Kết quả gồm additions, moves, unscheduled, conflicts và canApply. Không sửa input.
Thêm kiểm thử 7 ngày, việc không hạn, block đang diễn ra, giữ chỗ cũ nếu hợp lệ và đầu vào
có thứ tự khác nhau nhưng kết quả như nhau. Kiểm tra mọi khoảng đầu ra nằm đúng khung,
không giao nhau và không vượt hạn. Báo riêng ca thất bại, không đổi kỳ vọng để làm test xanh.
```

**Bộ ca thử cho P07** · Cùng ngày 15/03/2027, múi giờ Việt Nam, hiện tại 08:10, giờ làm 08:30–12:00 và 13:30–17:30, phạm vi một ngày. Mỗi ca độc lập. Không có lịch bận ngoài phần ghi trong ca. Mỗi việc được viết theo thứ tự `ID / số phút / hạn / ưu tiên`. Dấu gạch ngang ở hạn nghĩa là chưa có hạn. Mặc định các việc đều mở và chưa được xếp. Ca S08–S10 chọn chế độ xếp lại và chọn block A.

| Mã | Giờ bận và thay đổi đầu vào | Việc | Kỳ vọng |
| --- | --- | --- | --- |
| S01 | Bận 09:00–10:00 | A / 60 / 12:00 / 2 | A 10:00–11:00 |
| S02 | Bận 09:00–10:00 | A / 30 / 09:00 / 2 | A 08:30–09:00, kết thúc đúng hạn |
| S03 | Bận 08:30–11:30 | A / 60 / 15:00 / 2 | A 13:30–14:30, không cắt ngang nghỉ trưa |
| S04 | Đổi hiện tại thành 10:07 | A / 45 / 11:00 / 2 | A 10:15–11:00 |
| S05 | Bận 09:00–10:00 | A / 60 / 10:45 / 2 | Chưa xếp A, khoảng dài nhất 45 phút |
| S06 | Trống | A / 30 / 11:00 / 1 và B / 30 / 09:00 / 3 | B 08:30–09:00, A 09:00–09:30 |
| S07 | Trống | A / 30 / 11:00 / 3 và B / 30 / 11:00 / 1 | B 08:30–09:00, A 09:00–09:30 |
| S08 | Bận 09:00–10:00, A 10:00–11:00 chưa khóa, thêm hẹn 10:00–10:30 | A / 60 / 12:00 / 2 | Dời A đến 10:30–11:30, thêm hẹn mới |
| S09 | Như S08 nhưng A đã khóa | A / 60 / 12:00 / 2 | Xung đột, canApply=false, giữ nguyên A |
| S10 | Như S08 nhưng hạn sớm hơn | A / 60 / 11:00 / 2 | Không đủ giờ dời A, canApply=false, không ghi hẹn |
| S11 | Trống | A / 30 / 08:00 / 1 và B / 30 / – / 2 | A quá hạn, B 08:30–09:00 |
| S12 | Bận 08:30–12:00 và 13:30–17:30 | A / 15 / – / 1 | Không xếp được, không đề xuất ngoài giờ |

- [ ] Đủ S01–S12. Chạy cùng đầu vào nhiều lần ra cùng kết quả. Ca xung đột không làm mất lịch ban đầu.

### P08 · Xem trước và áp dụng cả phương án · 5–8 giờ

```text
Làm P08 theo mục 5.3 và 6. Kết nối planSchedule với preview và apply. Mặc định chỉ xếp
việc chưa có giờ, chế độ xếp lại cho chọn block tương lai chưa khóa. Cho chọn hôm nay hoặc 7 ngày.
Nếu tạo cuộc hẹn đụng giờ làm, thêm nút Thử xếp lại dùng cuộc hẹn nháp, chưa ghi xuống lịch.
Hiển thị từng giờ cũ, giờ mới, lý do, phần chưa xếp và nút Hủy, Áp dụng. Cho khóa hoặc mở khóa.
Máy chủ xác minh lại dữ liệu, quyền và tính hợp lệ tại lúc ghi. Ghi nguyên tử với cơ chế
chống lặp theo requestId. Hai bước preview và apply không được tin danh sách giờ do client tự sửa.
Viết test cho hủy xem trước, thay đổi lịch từ tab khác, bấm hai lần, và lỗi ở giữa giao dịch.
```

- [ ] Làm đúng ví dụ Sao Mai ở mục 1 bằng dữ liệu nhập tay. Bấm Hủy giữ nguyên lịch. Duyệt một bản xem trước đã cũ phải nhận thông báo tính lại.

### P09 · Hôm nay và nhắc việc trong ứng dụng · 3–5 giờ

```text
Làm P09. Kết nối màn Hôm nay với dữ liệu thật. Hiện lịch tiếp theo, việc đến hạn,
việc chưa xếp, quá hạn và block đã qua có việc chưa hoàn tất. Mỗi mục có hành động phù hợp.
Tạo trang chỉnh giờ làm từng ngày, ngày nghỉ và số phút nhắc trước. Chặn khung giờ giao nhau.
Khi mở ứng dụng, kiểm tra lịch lúc tải trang, khi quay lại tab và mỗi phút. Hiện nhắc trong
khoảng từ giờ bắt đầu trừ số phút nhắc tới ngay trước giờ bắt đầu. Cho đánh dấu đã xem.
Đặt lại nhắc khi đổi giờ. Bỏ qua mục đã hủy hoặc đã xong. Kiểm thử bằng đồng hồ giả.
```

- [ ] Lịch 14:00, nhắc trước 10 phút. Lúc 13:49 chưa hiện, 13:50 hiện, đã xem rồi tải lại không lặp. Dời lịch sang 15:00 thì nhắc lúc 14:50. Không hứa nhắc khi đóng ứng dụng.

## Chặng 4 · Từ ảnh đến kiến thức, việc và lịch

### P10 · Lưu và xem ảnh riêng tư · 3–5 giờ

```text
Làm P10 theo mục 7.1, chưa gọi AI. Nhận một ảnh JPEG, PNG hoặc WebP tối đa 5 MB từ
clipboard, chọn tệp hoặc camera khi trình duyệt hỗ trợ. Cho xem trước và hủy.
Tạo ghi chú trong Hộp thư nếu chưa có trang hiện hành. Lưu ảnh với trạng thái đang tải,
thành công hoặc thất bại. Kiểm tra định dạng thực, kích thước, số điểm ảnh và loại bỏ
thông tin vị trí. Dùng bucket riêng tư, RLS và đường dẫn theo chủ sở hữu. Tránh ghi URL ký vào log.
Dùng mã băm trong phạm vi một người để báo ảnh đã có, cho mở lại trang nguồn.
Nếu lưu DB và tệp không cùng thành công, dọn phần dở và cho thử lại. Thử tải tệp bằng tài khoản B.
```

- [ ] Dán ảnh vào Hộp thư, tải lại rồi mở được. Tệp sai loại và quá giới hạn có thông báo rõ. Người khác không lấy được ảnh theo ID hoặc đường dẫn. Chưa có lần gọi AI.

### P11 · Tạo bản nháp phân tích ảnh · 5–8 giờ

```text
Làm P11 theo đúng hợp đồng mục 7. Tạo analysis_runs và mô-đun máy chủ analyzeImage
với mock trả dữ liệu Sao Mai và live nhận ảnh từ Storage. Mặc định AI tắt, hiển thị rõ khi chạy mock.
Khi bấm Phân tích ảnh, cho biết ảnh sẽ được gửi đi đâu. Kiểm tra phiên, chủ ảnh, hạn mức
và requestId. Chỉ gửi ảnh cần thiết và chỉ dẫn, không cấp quyền gọi công cụ cho mô hình.
Kiểm tra cấu trúc kết quả với Zod và kiểm tra quy tắc ngày giờ riêng. Cho phép thiếu trường
dữ liệu theo quy ước null. Xử lý ảnh mờ, từ chối, timeout, trả sai định dạng và hết hạn mức.
Lưu bản nháp riêng. Hiện ảnh cạnh kết quả, hỗ trợ phóng to và đánh dấu điều chưa chắc.
Chưa được phép tạo việc, sửa ghi chú hay ghi lịch ở bước này. Viết test bằng mock cho mọi nhánh lỗi.
```

- [ ] Mở bản nháp và tải lại vẫn xem được. Sau phân tích, số việc và cuộc hẹn chưa thay đổi. Chữ trong bản nháp chưa xuất hiện trong tìm kiếm. Ghi riêng trạng thái đã thử hay chưa thử với dịch vụ thật.

### P12 · Duyệt từng đề xuất và lưu một lần · 4–7 giờ

```text
Làm P12. Cho chọn và sửa riêng văn bản, tóm tắt, thẻ, quyết định, việc và sự kiện.
Hiện đoạn chữ làm căn cứ bên cạnh từng đề xuất. Mặc định chưa chọn việc và cuộc hẹn.
Xác thực lại trường giờ, hạn và quyền. Không cho lưu lịch thiếu mốc thời gian. Có xung đột
thì giữ bản nháp, chỉ rõ mục cần sửa và cho bỏ chọn để lưu phần còn lại.
Ghi nội dung đã chọn vào đúng ghi chú, tạo các việc và hẹn có liên kết nguồn,
đánh dấu kết quả đã duyệt một lần trong cùng giao dịch. Cập nhật tìm kiếm.
Cho từ việc vừa tạo đi tới Xếp lịch. Viết E2E cho toàn bộ kịch bản mục 1,
hai tab xác nhận, xác nhận lại sau lỗi mạng và hủy mọi thay đổi trước khi lưu.
```

- [ ] Với ảnh Sao Mai, chỉ có một ghi chú nguồn, một việc và một sự kiện sau duyệt. Tìm `mau mau xanh` ra đúng ảnh thông qua ghi chú. Xếp việc lúc 10:00 rồi dời được sang 10:30 khi duyệt cuộc gọi mới.

## Chặng 5 · Hoàn thiện để dùng thật

### P13 · Nhập nhanh câu tiếng Việt · 3–5 giờ

```text
Làm P13 theo mục 3.2. Viết hàm parseQuickInput(text, now, timezone) bằng quy tắc có kiểm thử.
Nhận diện loại, tiêu đề, ngày giờ, thời lượng, hạn và trường cần hỏi. Ưu tiên khớp mẫu việc có
từ “hạn” trước khi khớp sự kiện. Hỗ trợ cả dấu nối thường và dấu nối dài, giờ có hoặc không có phút.
Không đoán năm, giờ còn thiếu hoặc ngày không hợp lệ. Trả văn bản gốc khi chưa nhận diện được.
Hiển thị biểu mẫu điền sẵn, cho chuyển loại và chỉnh sửa. Chỉ gọi các API đã có sau khi bấm Lưu.
Dùng sáu câu ở mục 3.2 làm test, thêm ca cuối tháng, cuối năm, năm nhuận và giờ sát nửa đêm.
```

- [ ] “Họp với An mai 9h-10h” ra đúng ngày ở Việt Nam. “Viết báo cáo 45p hạn mai 16h” ra việc chưa có giờ. “Họp chiều mai” yêu cầu bổ sung giờ.

### P14 · Xuất dữ liệu, thùng rác và xóa hẳn · 4–7 giờ

```text
Làm P14 theo mục 8. Xuất dữ liệu cá nhân thành ZIP có manifest, notes/*.md, tasks.json,
calendar.json, links.json và thư mục ảnh. Dùng ID ổn định, tên tệp an toàn, UTF-8 và dấu thời gian
có múi giờ. Nêu rõ phạm vi xuất. Không xuất phiên đăng nhập, URL ký, khóa hoặc bản nháp AI.
Cho xem, khôi phục và xóa hẳn ghi chú từ thùng rác. Nêu rõ ảnh và phân tích nào sẽ mất.
Khi xóa hẳn, giữ việc và lịch độc lập bằng cách gỡ tham chiếu nguồn, xóa quan hệ hai chiều.
Theo dõi việc xóa tệp riêng tư để thử lại nếu lỗi. Chỉ thông báo hoàn tất khi dọn xong.
Kiểm tra gói xuất bằng chương trình, đối chiếu số lượng và mở tệp mẫu. Chỉ chạy thử xóa trên dữ liệu giả.
```

- [ ] Qua K11 và K12. Sự cố khi xóa tệp có thể thử lại. Ghi chú A và ảnh A không xuất hiện trong gói của B.

### P15 · Kiểm tra bản phát hành riêng tư · 4–7 giờ

```text
Làm P15. Từ bản mã sạch, cài theo lockfile và README, dựng database thử mới từ migration.
Chạy lint, kiểm tra kiểu, unit, integration, E2E và build. Đối chiếu K01–K12, S01–S12,
sáu câu nhập nhanh và 10 mẫu ảnh. Phân biệt kết quả mock với dịch vụ thật. Không gửi ảnh
cá nhân tới bên ngoài để thử. Xem lại các luồng ở 360 px và 1280 px, thử bằng bàn phím.
Kiểm tra phân quyền, log, khóa, hạn mức, lỗi mạng, dung lượng tải ảnh và khả năng tắt AI.
Lập RELEASE.md với trạng thái Đạt / Chưa đạt / Chưa kiểm tra, bằng chứng và lỗi còn lại.
Viết cách sao lưu, thử phục hồi ở môi trường tách biệt và quay lại phiên bản trước.
Tạo bản build để xem trước cục bộ. Ghi hướng dẫn cấu hình môi trường riêng tư và kiểm tra sau triển khai.
Không tự phát hành công khai, không chạy migration trên dữ liệu thật hay mua dịch vụ.
```

- [ ] Có thể làm theo README trên máy mới. Xem được báo cáo kiểm thử, bản sao lưu thử và bằng chứng phục hồi. Mọi phần thiếu tài khoản, giới hạn môi trường hoặc khóa thật được liệt kê cụ thể.

## Khi gặp lỗi trong lúc vibe code

### Sửa một lỗi mà không làm hỏng luồng khác

```text
Tôi đang ở bước [Pxx]. Thao tác gây lỗi là [các bước]. Tôi kỳ vọng [kết quả].
Thực tế [mô tả, log đã loại thông tin riêng]. Hãy tái hiện lỗi, chỉ ra nguyên nhân bằng chứng cứ,
thêm một test thất bại đúng lỗi đó, sửa ít nhất có thể rồi chạy lại test liên quan.
Giữ nguyên chính sách phân quyền, kiểm tra kiểu và các điều kiện nghiệm thu.
Ghi cụ thể việc nào đã kiểm tra được và việc nào chưa. Không chuyển sang bước tiếp theo.
```

### Nhờ AI rà soát trước khi tạo mốc Git

```text
Đọc thay đổi chưa lưu vào Git và đối chiếu tiêu chí của bước hiện tại trong VIBE_CODING.md.
Chỉ đánh giá, chưa sửa. Ưu tiên mất dữ liệu, lộ dữ liệu giữa tài khoản, sai múi giờ, tạo dữ liệu trùng
và lịch bị thay đổi trước khi người dùng duyệt. Đưa cách tái hiện và đề xuất test cho từng lỗi.
Nếu không thấy lỗi, nêu khoảng trống kiểm thử còn lại. Phân biệt lỗi thực tế với gợi ý cải tiến.
```

### Bàn giao khi mở phiên mới

```text
Cập nhật PROGRESS.md ngắn gọn theo mẫu bên dưới. Đọc diff và kết quả kiểm thử vừa chạy.
Không chép khóa, dữ liệu cá nhân hoặc log dài. Ghi một bước kế tiếp duy nhất và lý do.
```

```markdown
## Bước vừa làm
- Mã bước và trạng thái …
- Hành vi hiện đã dùng được …
- Tệp chính hoặc migration …
- Lệnh kiểm thử và kết quả thực tế …
- Cách thử bằng tay …
- Dữ liệu giả, lỗi mở và phần chưa kiểm tra …
- Bước tiếp theo …
```
