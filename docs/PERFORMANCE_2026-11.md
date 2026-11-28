# Báo cáo tăng tốc Hải Kiều (28/11/2026)

Nhánh `claude/project-thread-f9qxor`, so với `main` tại `cff50b2` (bản đang chạy production).
Không chạm vào dữ liệu thật, không thêm migration, không triển khai.

## 1. Đã đo được gì, đo bằng cách nào

| Nguồn | Cách đo | Ghi chú |
|---|---|---|
| Mạng thật | 25 lượt GET `sales_tickets` từ trình duyệt trên máy Windows của chủ hộ (Việt Nam) tới Supabase production, chỉ đọc, không đăng nhập | p50 **244 ms**, p95 **344 ms**, lượt đầu (mở kết nối) **1.263 ms** |
| Nhật ký Supabase production (24 giờ) | `edge_logs` | Thời gian trong máy chủ: `sales_tickets` p50 68 ms, trong đó PostgREST + Postgres p50 **3 ms** |
| Cơ sở dữ liệu | `EXPLAIN ANALYZE` truy vấn chỉ đọc | Truy vấn tháng S1A 0,11 ms; giá đang dùng 1,7 ms; chi tiết hóa đơn 2,1 ms |
| Ứng dụng | Playwright, bản build production của `main` và của nhánh này, điện thoại 390×844, CPU chậm 4 lần, Supabase giả lập trong trình duyệt với độ trễ lấy mẫu từ 24 lượt đo thật ở trên (lượt đầu 1.263 ms). 7 lượt mỗi bản. | Dữ liệu giả cùng kích thước production: 653 sản phẩm, 1.025 dòng giá, 217 hóa đơn, ~50 ngày doanh thu. Không đọc/ghi dữ liệu thật. |

Không đo được trực tiếp trên production sau khi sửa vì nhánh chưa được triển khai. Các con số "Sau" là
đo trên bản build của nhánh với cùng điều kiện giả lập như "Trước".

## 2. Nguyên nhân đã xác minh

1. **Lỗi "Đang kiểm tra ngày này…" kéo dài** (đã tái hiện): lịch và ô nhập dùng hai trạng thái tháng
   riêng. Bấm mũi tên tháng làm lịch sang tháng khác nhưng ngày đang chọn vẫn ở tháng cũ, nên ô nhập bị khóa
   **vô thời hạn** cho tới khi chạm một ngày. Đây cũng là lý do lịch hiện tháng 7 trong khi ô nhập hiện
   tháng 11. Nhật ký production 14:47 ngày 28/11 cho thấy đúng chuỗi bấm 11 → 10 → 9 → 8 → 7.
2. **Mỗi lần đổi tháng là một lượt mạng ~250 ms**, không có bộ nhớ đệm; quay lại tháng vừa xem cũng gọi lại.
3. **Mạng là nút thắt, không phải cơ sở dữ liệu**: mỗi lượt gọi ~244 ms từ Việt Nam, cơ sở dữ liệu chỉ 0,1–3 ms.
   Vì vậy giảm số lượt gọi và gọi song song quan trọng hơn index.
4. **Đăng nhập chạy nối tiếp và lặp**: mở app phải chờ hồ sơ người dùng xong mới bắt đầu tải doanh thu;
   hồ sơ bị đọc 2–4 lần mỗi lần mở app (production: 4 lần trong 2 giây lúc 14:38 và 14:46) và đọc lại
   **mỗi lần quay lại tab**. Nếu lượt đọc đó lỗi mạng, app **đăng xuất** người dùng và mất số đang gõ.
5. **Trang Tài khoản đọc hồ sơ liên tục không dừng** (vòng lặp): 47 lượt trong 5 giây khi đo.
6. **Một gói JS 1,5 MB** (gồm cả PDF.js, Gemini) phải tải và phân tích trước khi hiện màn hình S1A.
7. **Mở thẳng đường dẫn `/s1a` trên Vercel trả về 404** (đã thấy trong trình duyệt của chủ hộ): thiếu cấu hình
   chuyển mọi đường dẫn về `index.html`. Người đã cài PWA thường không gặp vì service worker che lỗi này.
8. Tra cứu giá tải ~520 KB JSON (production) mỗi lần mở trang.

Không thấy: truy vấn N+1, `SELECT *` lớn trên danh sách (chỉ có ở chi tiết một hóa đơn, ≤ vài chục dòng),
yêu cầu tuần tự giữa các trang báo cáo/tra giá (đã song song từ trước).

## 3. Kết quả trước / sau (trung vị, 7 lượt; p95 trong ngoặc)

| Thao tác | Trước | Sau | Thay đổi |
|---|---|---|---|
| Mở lại app (đã đăng nhập trên máy) tới khi nhập được | 954 ms (1.051) | 552 ms (758) | **−42%** |
| Mở app lần đầu sau khi cập nhật (chưa có hồ sơ lưu) | 2.091 ms (2.342) | 2.216 ms (2.355) | ~bằng (+6%, trong vùng dao động) |
| JS phải tải trước màn hình đầu | 1.508 KB | 456 KB | **−70%** |
| Chuyển ngày trong tháng | 3 ms, 0 yêu cầu | 3 ms, 0 yêu cầu | bằng (vốn đã nhanh) |
| Chọn 10 ngày trong tháng trên lịch (tổng) | 228 ms, 0 yêu cầu | 262 ms, 0 yêu cầu | ~bằng; mỗi lần chạm 20 → 25 ms, đều < 100 ms |
| Sang tháng trước | 307 ms, 1 yêu cầu, **ô nhập bị khóa** | 25 ms, 0 yêu cầu, ô nhập dùng được | **−92%** |
| Quay lại tháng hiện tại | 253 ms, 1 yêu cầu | 20 ms, 0 yêu cầu | **−92%** |
| Lùi ngày qua ranh giới tháng (01/11 → 31/10) | 252 ms, 1 yêu cầu | 28 ms, 0 yêu cầu | **−89%** |
| Lưu doanh thu (tới khi lịch + tổng tháng cập nhật) | 259 ms, 1 yêu cầu | 279 ms, 1 yêu cầu | bằng (chờ máy chủ xác nhận) |
| Sửa doanh thu | 287 ms | 293 ms | bằng |
| Mở Tra cứu giá lần đầu | 439 ms | 498 ms | +59 ms (lần đầu dựng màn hình tách gói) |
| Mở lại Tra cứu giá | 313 ms, 3 yêu cầu, 467 KB | 69 ms, 0 yêu cầu | **−78%** |
| Gõ tìm sản phẩm (mỗi phím) | 49 ms (85) | 34 ms (47) | **−31%** |
| Mở Báo cáo lần đầu | 307 ms | 339 ms | +32 ms |
| Mở lại Báo cáo | 316 ms, 4 yêu cầu | 40 ms, 0 yêu cầu | **−87%** |
| Mở Hóa đơn đã nhập lần đầu | 346 ms | 380 ms | +34 ms |
| Yêu cầu trùng khi mở app | 1 | 0 | |
| Đọc hồ sơ ở trang Tài khoản trong 5 giây | 47 (không dừng) | 2 | |

Ghi chú trung thực:
- "Mở app lần đầu" chưa nhanh hơn trong giả lập vì lượt gọi đầu tiên phải mở kết nối (1.263 ms). Bản mới thêm
  `preconnect` để mở kết nối song song với lúc tải JS; giả lập không mô phỏng được điều này nên **chưa đo** được lợi ích.
- Mở các trang phụ lần đầu chậm hơn 30–60 ms do tách gói (React dựng thêm một nhịp). Bù lại mã các trang
  này được tải sẵn khi điện thoại rảnh, và mở lại nhanh hơn 4–8 lần.
- Lưu doanh thu không làm "giả vờ thành công": màn hình chỉ đổi sau khi cơ sở dữ liệu xác nhận, nên vẫn mất một lượt mạng.

## 4. Thay đổi

**S1A**
- Một truy vấn có giới hạn cho cả tháng (`sale_date >= đầu tháng and < đầu tháng sau`, 4 cột) nuôi cả ô nhập,
  lịch, tổng tháng, số ngày đã ghi/thiếu. Dữ liệu được đánh chỉ mục theo ngày bằng `Map`
  (dựng O(n), n ≤ 31; tra một ngày O(1)). Ngày có **hơn một dòng** được báo rõ và khóa sửa, không gộp im lặng.
- Lịch luôn hiển thị tháng của ngày đang chọn. Mũi tên tháng chuyển sang cùng ngày ở tháng kia
  (31/10 → 30/11). "Về hôm nay" và chọn ngày trên lịch đều cùng một cách.
- Tải sẵn tháng trước và tháng sau khi tháng hiện tại đã hiện.
- Phân biệt rõ: đang tải tháng, lỗi tải (không bao giờ hiện là "chưa có doanh thu"), ngày chưa ghi, ngày đã ghi,
  tháng đã chốt, ngày bị trùng dòng.
- Lưu/sửa/xóa: cập nhật đúng tháng trong bộ nhớ đệm, giữ ngày đang chọn, không tải lại trang; chặn bấm lưu
  nhiều lần (3 lần bấm → 1 yêu cầu). Lỗi mạng: giữ số đang gõ, báo lỗi, không báo thành công.
- Màn hình rộng: hai cột (ô nhập bên trái, lịch bên phải) và danh sách "ngày chưa ghi" bấm được; S1A gói gọn
  trong một màn hình 1440×900. Điện thoại giữ bố cục một cột như cũ.

**Bộ nhớ đệm dùng chung** (`src/lib/queryCache.js`, không thêm thư viện): gộp các yêu cầu trùng đang chạy,
hiện dữ liệu đã có ngay rồi đọc lại nền khi cũ (S1A 30 giây, tra giá 60 giây), đọc lại khi quay về app hoặc có
mạng lại (để thấy số người nhà vừa nhập trên máy khác), một lượt đọc bắt đầu trước khi lưu sẽ bị bỏ để không
ghi đè số mới, lỗi khi đọc nền giữ số cũ. Dùng cho S1A, Tra cứu giá, Báo cáo, Hóa đơn đã nhập. Lưu/xóa/sửa
hóa đơn xóa bộ đệm giá, báo cáo, danh sách hóa đơn; lưu doanh thu xóa bộ đệm báo cáo.

**Đăng nhập**: mở app ngay bằng hồ sơ đã lưu trên máy, kiểm tra hồ sơ song song với việc tải doanh thu;
tài khoản bị khóa vẫn bị đăng xuất khi máy chủ trả lời. Không đọc lại hồ sơ khi quay lại tab hay khi làm mới
token. Lỗi mạng không còn đăng xuất người dùng. Sửa vòng lặp ở trang Tài khoản.

**Tải trang**: tách gói theo màn hình (S1A trong gói chính; PDF.js chỉ tải khi mở "Nhập sổ cũ"); tải sẵn mã
4 màn hình hằng ngày khi rảnh; `preconnect` tới Supabase; `vercel.json` để mở thẳng `/s1a`, `/bao-cao`… không 404.

**Tra cứu giá**: chuỗi không dấu của từng sản phẩm tính một lần thay vì mỗi phím gõ.

## 5. Cơ sở dữ liệu

- Không có thay đổi nào được áp dụng. Không cần index mới cho tốc độ hiện tại.
- Phát hiện: `idx_sales_tickets_sale_date` trùng với ràng buộc `sales_tickets_sale_date_key`;
  `idx_closed_periods_period_month` trùng với `unique_period`; `price_history.invoice_id` (khóa ngoại) chưa có index.
  SQL dọn dẹp tùy chọn ở `docs/optional-index-cleanup.sql`, **chưa chạy**, lợi ích hiện tại gần như bằng 0.
- Chính sách RLS trên `profiles` dùng `auth.uid()` theo từng dòng (advisor cảnh báo); bảng có 3 dòng nên không ảnh hưởng.

## 6. Kiểm thử

- `npm test`: 68/68 đạt (61 cũ + 7 mới cho bộ nhớ đệm, chỉ mục tháng, mũi tên tháng).
- `node tests/perf/runScenarios.mjs`: 20/20 đạt trên bản mới (bản cũ: 18/20; trượt E1 hai máy và F6 bấm lưu nhiều lần):
  - B: bấm tháng nhanh với phản hồi về sai thứ tự (tháng 10 trễ 2,5 s) → màn hình vẫn đúng ngày đang chọn;
    bấm nhanh 05 → 09/11 rồi lưu → chỉ 09/11 thay đổi.
  - D: tạo dòng tạm, kiểm tra DB, ô nhập, lịch, tổng tháng; sửa; không trùng dòng; xóa dòng tạm, tổng trở về như cũ.
  - E: hai trình duyệt; máy A lưu, máy B quay lại app → thấy số mới.
  - F: mất mạng khi tải tháng → báo lỗi, khóa ô nhập, không hiện "chưa có doanh thu"; mất mạng khi lưu → không báo
    thành công, giữ số, không ghi; bấm lưu 3 lần → 1 yêu cầu, 1 dòng.
- Ảnh chụp: 360×640, 390×844, 768×1024, 1440×900, 1920×1080; không tràn ngang, không lỗi console.
- Dữ liệu tạm: chỉ tạo trong cơ sở dữ liệu giả lập trong trình duyệt. **Không tạo/sửa/xóa dòng nào trên production.**

## 7. Còn lại

- Mỗi lượt lưu vẫn mất ~250–300 ms do khoảng cách Việt Nam → máy chủ Supabase Tokyo (qua Hồng Kông).
  Muốn nhanh hơn nữa cần chuyển dự án Supabase sang vùng Singapore (việc lớn, cần chủ hộ quyết).
- Tra cứu giá lần đầu vẫn tải ~520 KB; có thể giảm bằng một hàm RPC trả đúng một giá đang dùng cho mỗi sản phẩm
  (hiện có 121 sản phẩm nhiều hơn một giá đang dùng, xem `docs/OWNER_ACTIONS_2026-11.md` mục 3).
- Cách chạy lại phép đo: `npm run perf` và `npm run perf:scenarios` (cần Playwright).
