> **Đã ngừng (29/11/2026).** Tính năng Bán hàng nhanh (giỏ hàng, đơn hàng, quét mã vạch/QR, giá bán do người bán nhập) đã được gỡ khỏi ứng dụng. Thay thế bằng tra giá bằng ảnh trong Tra cứu giá: xem `docs/VISUAL_PRICE_LOOKUP.md`. Tài liệu này chỉ còn giá trị lịch sử.

# Báo cáo Codex — Quick Checkout

**Kết luận:** **READY FOR CLAUDE AUDIT** đối với nền tảng kỹ thuật và trải nghiệm thử nghiệm. Migration và RPC đã chạy trên PostgreSQL 17 thật với schema fixture tối thiểu; chưa chạy trong một project Supabase hoàn chỉnh. Chưa đủ bằng chứng để gọi là production-ready: camera vật lý chưa được kiểm tra và chưa có ảnh để đo accuracy nhận diện.

## A. Tóm tắt

Đã triển khai trang bán hàng nhanh theo hướng mobile-first: tìm sản phẩm catalog, thêm/sửa số lượng, nhập và xác nhận giá bán thực tế, cảnh báo giá thấp hơn mức tối thiểu, tính tổng VND an toàn, quét barcode, gợi ý ứng viên từ ảnh và lưu biên nhận nội bộ qua RPC có idempotency. Biên nhận không ghi S1A, không sinh hóa đơn thuế và không tạo/ghép/xóa sản phẩm.

Nền tảng đã tích hợp với price book và chính sách giá mới nhất trên `origin/main`. Claude được đề nghị audit toàn bộ thiết kế và thay đổi mọi phần cần thiết; đây không phải giới hạn phạm vi Claude.

## B. Quyết định công nghệ

- Camera: `navigator.mediaDevices.getUserMedia` do `@zxing/browser` quản lý qua `decodeFromConstraints`, ưu tiên camera `environment`; stream dừng khi đóng camera/unmount. `BarcodeDetector` không được chọn làm decoder duy nhất vì hỗ trợ trình duyệt không đồng đều.
- Barcode: `@zxing/browser@0.2.1`, lazy-loaded, MIT, cấu hình EAN-8/EAN-13/UPC-A/UPC-E; GTIN checksum được kiểm tra trước khi lookup. Mã chưa xác minh cần người bán chọn sản phẩm.
- Vision: Edge Function `recognize-checkout-product` gọi `gemini-3.8-flash` bằng API key phía server. Client không gửi UUID/giá cho model và chỉ gửi ảnh khi người dùng chụp/chọn. Function kiểm tra token/profile, chặn ảnh rỗng/quá cỡ, có timeout, giới hạn request best-effort theo isolate và không log ảnh/response thô.
- Gemini chỉ trích xuất thuộc tính nhìn thấy. Matching diễn ra local với catalog hiện có; không để model tự chọn product UUID hay tự thêm hàng. Tất cả ứng viên AI cần người bán xác nhận.
- Tài liệu nguồn: [ZXing browser](https://github.com/zxing-js/browser), [MDN BarcodeDetector](https://developer.mozilla.org/en-US/docs/Web/API/BarcodeDetector/BarcodeDetector), [Gemini API models/pricing](https://ai.google.dev/gemini-api/docs/pricing), [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security).

## C. Thuật toán và cấu trúc dữ liệu

- Tìm tên: NFKC, lowercase tiếng Việt, bỏ dấu, chuẩn hóa `đ` thành `d`, thay punctuation bằng khoảng trắng; mọi token tìm kiếm phải xuất hiện trong nội dung index của card hoặc thành viên nhóm.
- Barcode: kiểm tra độ dài 8/12/13/14 và checksum GTIN. Mapping verified trỏ về UUID thật. Unit khác sau chuẩn hóa hoặc product không bán được thì dừng auto-match.
- Duplicate scan: gate nhận một mã đến khi được rearm rõ ràng. Gate gắn order idempotency key vào sự kiện để không thêm nhầm vào một order mới sau khi callback cũ đến muộn. Muốn cố ý quét cùng hàng lần nữa, người dùng chủ động bấm rearm.
- AI attributes: brand, product type, flavor, variant, size, packaging, barcode, visible text. Danh sách ứng viên tối đa 3, điểm dựa trên brand 0.30, loại 0.24, vị 0.20, biến thể 0.12, text 0.14; size khớp được cộng tín hiệu và size đã đọc nhưng khác size catalog sẽ bị loại. Điểm 0.14 chỉ là mức lọc hiển thị, chưa phải confidence đã hiệu chuẩn. Packaging hiện thu thập nhưng chưa đưa vào điểm.
- Chi phí: text search `O(N*T)` với N sản phẩm và T token truy vấn; candidate ranking `O(N*K + N log N)` với K token thuộc tính; lookup barcode trung bình `O(1)` qua Map.

## D. Giá, giỏ hàng và lưu đơn

- Catalog lấy từ `queryPriceBook` dùng nhóm logic đã được xác minh, `priceHistory` và `pricingPolicy` dùng chung; ID đại diện vẫn là product UUID gốc, danh sách nhóm được snapshot.
- Cost mới nhất được PostgreSQL đọc lại theo ngày nhập, ngày tạo và ID; loại dòng khuyến mãi/chiết khấu `KM`, giá rỗng, 0, âm, sai hoặc ngoài giới hạn bị bỏ qua. Khi nguồn giá đổi, RPC trả `CHECKOUT_PRICE_BOOK_CHANGED` và UI cho tải lại.
- Giá tối thiểu dùng chính sách của chủ: `ceil(cost * 200 / (197 * 1000)) * 1000`; 14.000đ cho ra tối thiểu 15.000đ. Đây là giá tham khảo/cảnh báo; giá thực tế bắt buộc nhập và bấm xác nhận.
- VND dùng số nguyên an toàn; mỗi dòng kiểm tra `quantity * unit_price` và tổng đơn chống vượt `Number.MAX_SAFE_INTEGER`. Số lượng 1–999, tối đa 200 dòng.
- Khi bắt đầu lưu, component khóa giỏ đồng bộ trước khi gửi RPC và ghi trạng thái `completion_pending` kèm đúng payload/idempotency key vào localStorage. Lỗi chưa rõ kết quả giữ nguyên khóa để retry; chỉ lỗi có xác nhận transaction rollback mới mở lại giỏ. Nháp localStorage tách theo user ID, tránh trộn nháp giữa hai tài khoản trên cùng máy.
- RPC snapshot tên gốc, tên hiển thị, đơn vị, UUID nhóm, nguồn giá, cost, minimum, barcode và cờ dưới mức tối thiểu. Idempotency key duy nhất, gắn với người tạo và fingerprint payload. Retry lỗi mạng giữ nguyên payload/key; lỗi DB xác định mới mở khóa.
- Giới hạn cần Claude audit: RPC xác nhận mọi UUID trong payload đang ACTIVE/bán được và kiểm tra nguồn giá trong tập UUID đó, nhưng chưa đối chiếu tập thành viên với registry nhóm đã xác minh ở backend; cấu hình nhóm hiện là shared JS static data. Vì vậy không coi snapshot nhóm do client gửi là bằng chứng backend về quan hệ tương đương.
- Bảng mới bật RLS, cấp đọc cho authenticated, cấm ghi trực tiếp; ghi chỉ qua RPC. Rollback thu hồi quyền RPC thêm mới và giữ biên nhận/lịch sử. Mọi giá trị ghi là biên nhận nội bộ, không kết nối S1A/VAT.

## E. Benchmark nhận diện và hiệu năng

`docs/quick-checkout-recognition-candidate-index.json` chứa 32 UUID catalog thuộc 9 nhóm hàng. Không có ảnh, license, nhãn ảnh hay split dev/evaluation, vì vậy đây **chưa phải benchmark dataset**.

| Chỉ số | Kết quả |
|---|---|
| Exact product/unit, Top-3 | Chưa đo — chưa có bộ ảnh gán nhãn |
| False automatic-add | Không có model auto-add theo thiết kế; vẫn chưa có số liệu ảnh thực tế |
| Tỷ lệ cần xác nhận / từ chối hàng không rõ | Chưa đo |
| Barcode success/latency | Chưa đo trên thiết bị hoặc barcode ảnh thật |
| AI latency median/P95, API cost | Chưa gọi API trong kiểm thử; không đo |
| Bundle Quick Checkout | 39.6 KB chưa gzip, 13.24 KB gzip trong build hiện tại |

Không đưa ra tuyên bố accuracy hay latency đầu cuối. Cần ảnh sản phẩm được chủ cửa hàng cho phép sử dụng, mẫu biến thể khó và điều kiện mờ/xoay/chói/che khuất, tách riêng evaluation set rồi mới báo cáo số liệu.

## F. Xác minh đã chạy

- `npm test`: **167 passed, 0 failed**; gồm logic cart/money/matching/scan gate, shared price-book integration, giới hạn request Vision, MIME/base64 ảnh, khóa draft theo tài khoản, hủy đọc ảnh, và migration fixture.
- Migration fixture chạy bằng **PGlite/PostgreSQL WASM**, kiểm tra role, GTIN checksum, parity giá, nguồn giá thuộc thành viên khác đại diện, idempotent replay cùng người, chặn người khác replay, chặn ghi trực tiếp và rollback giữ dữ liệu.
- Sau đó áp dụng chính migration trên **PostgreSQL 17 server thật** trong Docker container riêng `--network none`, không gắn port và không dùng project Supabase đang chạy. Dùng fixture tối thiểu cho `auth.users`, `profiles`, `products`, `price_history`; kiểm tra được minimum 14.000→15.000, GTIN hợp lệ, RPC tạo receipt 10.000đ, replay cùng user trả đúng order cũ, authenticated không có quyền INSERT trực tiếp, rollback thu hồi execute nhưng giữ receipt. Đây chưa phải kiểm thử toàn bộ schema/configuration của Supabase project.
- Vision Edge Function có giới hạn đọc JSON theo byte trước khi parse, kiểm tra base64 và MIME JPEG/PNG/WebP; helper regression được Node chạy độc lập. Client hủy đọc ảnh trước upload được kiểm tra bằng fake FileReader. `deno check` chưa chạy vì Deno CLI không có trên máy; esbuild xác nhận cú pháp TypeScript.
- Matching Vision dùng packaging như một tín hiệu xếp hạng cho biến thể; điểm vẫn là heuristic, không phải xác suất và chưa đo trên ảnh có nhãn.
- `npm run build`: **passed**. Cảnh báo đã có của project: `caniuse-lite` cũ; chunk S2aImportWizard khoảng 519 KB và hai chunk chính khoảng 457–458 KB. Chunk Quick Checkout khoảng 41.4 KB / 13.8 KB gzip.
- Browser preview: tìm Coca-Cola, thêm dòng, nhập 12.000đ, xác nhận và hoàn tất receipt mô phỏng thành công; không có RPC hoặc dữ liệu thật được ghi.
- Viewport 360×640, 390×844, 430×932, 768×1024, 1440×900 và 1920×1080: document không tràn ngang.
- Camera thiết bị thật, Gemini API thật và tích hợp với toàn bộ schema/configuration của Supabase project: **chưa chạy**. Migration và RPC đã được xác minh độc lập trên PostgreSQL 17; không áp dụng migration lên project production.

## G. Giới hạn và rủi ro còn lại

- Nhận dạng AI chưa có benchmark ảnh; điểm candidate chưa hiệu chuẩn. Nhãn `packaging` hiện chưa ảnh hưởng xếp hạng.
- RPC chưa xác minh danh sách UUID nhóm do client gửi với registry nhóm ở backend; payload mặc định đến từ shared price book nhưng đây chưa phải kiểm soát server chống client tự tạo nhóm.
- Rate limit/concurrency map của Edge Function nằm trong bộ nhớ isolate; đây là giảm tải best-effort, không phải bộ đếm phân tán hay quota cứng.
- Chưa kiểm tra quyền camera, tự chọn camera sau, độ trễ/quét liên tục, autofocus và lifecycle trên iOS/Android thật.
- Migration chạy thành công trên PostgreSQL 17 với fixture tối thiểu, nhưng chưa chạy trên một project Supabase cô lập có schema/configuration thật. Cần kiểm tra version/cấu hình Data API project trước khi áp dụng; migration tự cấp `SELECT`/`EXECUTE` có chủ đích nhưng exposure còn phụ thuộc cấu hình dự án.
- Giá bán thực tế do người vận hành quyết định; minimum price không khóa giao dịch dưới ngưỡng. Nếu tên nhóm/catalog thay đổi đồng thời, cần thao tác refresh và xem lại giỏ.
- Không có screenshot file được commit. Browser preview đã được kiểm tra trong phiên Codex; Claude cần chụp ảnh trước/sau khi redesign trên worktree riêng.

## H. Git và bàn giao

- Repo: `gitdev-mdat/GroceryStoreManagement`
- Branch: `codex/quick-checkout-core`
- Base: `origin/main` `96fe38048dbd6c9e601bdb2c53d764f093fa809b`
- Code baseline commit: `682a8de360dde8ddc304cf98ebac0a1602fcc9bd`
- Pull request nháp: https://github.com/gitdev-mdat/GroceryStoreManagement/pull/10. PR UX specification/mockup của Claude được giữ riêng tại https://github.com/gitdev-mdat/GroceryStoreManagement/pull/9.
- Giao diện component/service, payload và phân loại module ổn định/đang hoạt động: `docs/QUICK_CHECKOUT_INTERFACES.md`.
- Migration: `supabase/migrations/20261129063016_quick_checkout_core.sql`; chưa áp dụng production. Rollback bảo toàn lịch sử tại `supabase/rollback/quick_checkout_core.sql`.
- Environment: Edge Function cần `GEMINI_API_KEY`; project cần `SUPABASE_URL`/`SUPABASE_ANON_KEY` theo cấu hình hiện có. Không có secret nào được ghi vào mã nguồn.
- Hướng dẫn local preview: `npm install`, `npm run dev -- --host 0.0.0.0`, mở `/?quick-checkout-preview=1`. Preview chỉ dùng dữ liệu giả và không lưu đơn.
