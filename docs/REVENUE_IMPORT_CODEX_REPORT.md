# Báo cáo Codex — nhập doanh thu và đối soát sao kê

Ngày cập nhật: 29/11/2026
Trạng thái: checkpoint kỹ thuật để Claude kiểm tra độc lập; chưa phải bản sẵn sàng triển khai.

## Đã triển khai

- Bổ sung bộ khung nhập S2A và sao kê ngân hàng theo phiên, tệp và trang; dữ liệu có RLS theo chủ sở hữu, audit, checkpoint và lưu PDF riêng tư.
- Giữ S2A như chứng từ nguồn. Ánh xạ dòng đã đọc vào bảng lưu trữ riêng và tạo góc nhìn tổng hợp theo ngày; không ghi vào `sales_tickets`.
- Khóa đường nhập S1A cho tháng 01–03/2026 cả khi lập kế hoạch lẫn ngay trước thao tác ghi, kể cả khi nhận một kế hoạch cũ hoặc bị tạo giả.
- Thêm render PDF từng trang, cấu trúc OCR Gemini theo schema, xác thực hậu xử lý, nhận diện trùng ở mức ứng viên, kiểm tra số dư chạy, tổng hợp doanh thu có phân loại, và báo cáo đối chiếu độc lập.
- Thêm hợp đồng dịch vụ để lưu phiên/tệp/trang, phục hồi upload, lưu bản ghi idempotent, retry trang và lưu kết quả đối chiếu. Vẫn cần UI/job runner gọi các hợp đồng này.

## Thư viện và lựa chọn

- PDF.js (`pdfjs-dist` khóa ở 6.1.200) dùng để đọc/render PDF trong trình duyệt.
- Gemini 2.5 Flash qua Supabase Edge Function chỉ xử lý từng trang ảnh sau khi người dùng xác nhận việc gửi dữ liệu ra dịch vụ bên ngoài. API key chỉ ở server; giới hạn kích thước, timeout, parser JSON và kiểm tra role được áp dụng.
- Tesseract và PaddleOCR được xem xét. Chưa chọn vì chưa có ảnh sao kê thật để đo độ chính xác và chưa có căn cứ thêm runtime/model phục vụ tại chỗ. PaddleOCR có tài liệu chính thức về tiếng Việt và pipeline tài liệu/bảng; lựa chọn có thể đổi sau khi đo trên tài liệu thật.
- Không khẳng định Gemini hay mô hình nào có độ chính xác tốt hơn trên sao kê Agribank; chưa chạy benchmark đối chiếu.

## Thuật toán và an toàn dữ liệu

- Giá trị VND dùng `BigInt`; phép cộng theo ngày kỳ vọng O(n) thời gian, O(k) bộ nhớ cho k ngày.
- Kiểm tra số dư chỉ nối các dòng kề nhau hoặc hai trang đã xác minh liên tiếp; trang bị thiếu không được bỏ qua khi tính.
- File trùng dùng SHA-256 theo chủ sở hữu; hash ảnh gần giống và bản ghi giao dịch chỉ tạo gợi ý xem lại. Không tự loại dòng.
- Bank inflow, doanh thu bán hàng đã xác nhận, tiền mặt đã ghi nhận, khoản ngoài doanh thu và khoản chưa phân loại được tách riêng; không cộng bank receipt vào doanh thu S1A đã có.
- Migration tạo bảng mới, policy mới và bucket riêng tư; không sửa bảng doanh thu, hóa đơn, danh mục hàng hay khóa kỳ. Hướng rollback là tắt mã tính năng và giữ lại bằng chứng; không có lệnh tự xóa dữ liệu.

## Kết quả kiểm tra thực tế

- **Unit/PGlite:** 25 kiểm thử thuộc nhóm revenue-import, OCR, history import và migration qua.
- **PostgreSQL 16 cục bộ:** migration chạy hai lần; xác minh owner isolation, storage riêng tư, VND nguyên, guard loại bản ghi và trạng thái trang, audit event, cùng một dòng S2A có sẵn vẫn nguyên giá trị. Đây là cơ sở dữ liệu test hủy được, không phải production.
- **Regression toàn repo:** 196 qua, 1 lỗi cũ không liên quan ở `tests/quickCheckoutReleaseMigration.test.js` vì registry Quick Checkout cần sinh lại. Không sửa file Quick Checkout ngoài phạm vi.
- **Build:** `npm run build` qua. Có cảnh báo chunk S2A khoảng 520 kB.
- `npm ci` cho biết 21 cảnh báo audit dependency hiện có; chưa xử lý trong checkpoint này.

## Những điều chưa thể báo cáo

Không tìm thấy `BCT_Thang3.pdf` hoặc ảnh sao kê Agribank trong attachment hay repository. Vì vậy chưa thể xác nhận 91 dòng / 54.145.000 VND từ chứng từ thật; chưa chạy OCR thật, chưa có độ chính xác số, thời gian/trang, thông lượng, chi phí API, thử nghiệm trình duyệt xuyên suốt hoặc phục hồi khi nhà cung cấp ngắt. Không tạo số liệu giả để lấp khoảng trống.

UI nhập nhiều tệp và luồng người vận hành xem ngoại lệ chưa hoàn tất. Migration chưa chạy trên production; chưa cập nhật dữ liệu production, triển khai, merge hay áp dụng migration.

## Nhánh và PR

- Nhánh: `codex/revenue-import-engine`.
- Commit triển khai checkpoint: `2e8b3f05bc6ee37f172c4c4309fc59d8c9fec82e`.
- PR nháp: [#13 — feat: add resumable revenue import foundation](https://github.com/gitdev-mdat/GroceryStoreManagement/pull/13). SHA mới nhất được GitHub hiển thị ở PR head sau các cập nhật review/tài liệu.
