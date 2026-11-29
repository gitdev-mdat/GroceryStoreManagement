> **Đã ngừng (29/11/2026).** Tính năng Bán hàng nhanh (giỏ hàng, đơn hàng, quét mã vạch/QR, giá bán do người bán nhập) đã được gỡ khỏi ứng dụng. Thay thế bằng tra giá bằng ảnh trong Tra cứu giá: xem `docs/VISUAL_PRICE_LOOKUP.md`. Tài liệu này chỉ còn giá trị lịch sử.

# Bán hàng nhanh — Đặc tả UX

Trạng thái: bản thiết kế song song, viết khi Codex chưa commit (ngày 29/11/2026).
Cơ sở đối chiếu: `origin/main` @ `96fe380` và bản nháp chưa commit của Codex trong worktree `HaiKieu-quick-checkout` (chỉ đọc, không sửa).
Mẫu giao diện tĩnh: `docs/quick-checkout-mockup/index.html?s=<trạng thái>` (`scan`, `empty`, `price`, `line`, `ai`, `unknown`, `denied`, `offline`, `done`, `collapsed`). Đây là bản vẽ, không phải mã ứng dụng.

Tài liệu này không thay thế phần kỹ thuật của Codex. Nó quy định màn hình phải hoạt động thế nào với người bán, và liệt kê các điểm kỹ thuật cần sửa để màn hình làm được như vậy.

---

## 1. Người dùng và bối cảnh

- Một người đứng quầy, một tay cầm hàng, một tay cầm điện thoại, khách đang chờ.
- Mắt nhìn hàng và khách, chỉ liếc màn hình. Màn hình phải đọc được trong một cái liếc.
- Mạng 4G chập chờn. App cài dạng PWA, màn hình dọc.
- Nhân viên (STAFF) cũng dùng. Khách có thể nhìn thấy màn hình.

Ngân sách thao tác cho một đơn 5 món đã có giá và mã đã gắn:
**mở màn hình (1) → quét 5 món (0 chạm) → Hoàn tất (1) → Đơn mới (1) = 3 chạm.**
Bản nháp hiện tại cần khoảng 5 × (Quét tiếp + gõ giá + Xác nhận giá) + Hoàn tất ≈ 16 chạm và 5 lần gõ số.

## 2. Luồng chính

```
Mở "Bán hàng" ─► camera tự bật (nếu đã từng cho phép)
   └─► đưa hàng vào khung ─► mã đọc được
         ├─ mã đã gắn sản phẩm ─► tự thêm, rung + tiếng bíp, hiện "Đã thêm …" 1,5 giây
         ├─ mã chưa gắn ─► bảng "Mã mới" (tìm tên ─► chạm 1 lần = gắn mã + thêm vào đơn)
         └─ mã hỏng ─► dòng trạng thái "Mã chưa rõ, đưa lại gần hơn" (không chặn)
   └─► không có mã / mã không đọc được ─► chạm nút chụp ─► AI đọc bao bì
         └─► bảng "Đây là sản phẩm nào?" (tối đa 3 ứng viên) ─► chạm 1 lần = thêm
   └─► món chưa có giá ─► dòng hiện "Nhập giá" ─► chạm ─► bảng nhập giá ─► Xong
   └─► Hoàn tất ─► chờ máy chủ xác nhận ─► màn hình "Đã lưu đơn" ─► Đơn mới
```

Quy tắc chung:
- Camera là một khung duy nhất. Không có nút "Mở camera quét mã", "Chụp ảnh nhận diện", "Chọn ảnh" đứng riêng. Quét mã chạy liên tục; nút chụp (AI) và nút chọn ảnh nằm ngay trên khung camera.
- Tìm tên luôn nằm ngay dưới camera. Đây là đường dự phòng cho mọi lỗi.
- Không có đoạn giải thích. Mỗi thông báo ≤ 1 dòng (≤ 45 ký tự trên 360 px).
- Tổng tiền chỉ hiện **một lần**, ở thanh cuối màn hình.

## 3. Bố cục

### 3.1 Điện thoại (360–430 px)

Từ trên xuống (ảnh: `de-xuat/quet-390x844.png`):

| Vùng | Cao | Nội dung |
|---|---|---|
| Thanh tiêu đề | 52 px | ☰ · "Bán hàng" · "Đơn gần đây" |
| Camera | `min(32vh, 230px)`, tối thiểu 168 px | Khung ngắm, dòng trạng thái góc trên trái, nút thu gọn góc trên phải, nút chụp AI + chọn ảnh ở đáy khung |
| Ô tìm tên | 46 px | Placeholder "Tìm tên hàng" |
| Đơn hàng | còn lại, cuộn | Dòng đầu: "4 dòng · 9 món" + "Xóa đơn"; mỗi món một dòng 62 px |
| Thanh thanh toán | 72 px + safe-area | "Tổng tiền" + số lớn bên trái, nút chính bên phải (vùng ngón cái) |

- Ở 390×844, không cuộn vẫn thấy camera, ô tìm, 4 dòng hàng và thanh thanh toán. Ở 360×640 thấy 3 dòng. Bản nháp hiện tại chỉ thấy khoảng 1 dòng (mỗi dòng cao khoảng 330 px).
- **Thu gọn camera** (nút ˄ hoặc tự động khi đơn ≥ 5 dòng và người dùng cuộn danh sách): camera thành một dải 48 px "Camera đang tạm dừng · Quét tiếp". Thu gọn thì **dừng luồng camera** (tiết kiệm pin, tắt đèn camera). Ảnh: `collapsed-390x844.png`, 7 dòng hiện đủ.
- **Thanh điều hướng dưới của app**: ẩn trên trang này khi đơn có hàng, để thanh thanh toán nằm sát đáy. Hiện lại khi đơn trống. (Bản nháp đang đặt thanh tổng ở `bottom-14` chồng lên tab bar và không tính safe-area.)
- Thanh thanh toán dùng `padding-bottom: env(safe-area-inset-bottom)`; trang cần `viewport-fit=cover` (đã có trong `index.html` của app thì giữ, chưa có thì thêm).

### 3.2 Máy tính bảng dọc (768 px)

Giống điện thoại, camera cao 300 px, bảng nổi (bottom sheet) rộng 520 px canh giữa.

### 3.3 Màn hình rộng (≥ 1024 px)

Hai cột: trái là camera (cao 440 px) + ô tìm; phải là đơn hàng 420 px dính đầu trang, thanh thanh toán nằm cuối cột phải. Bảng nổi thành hộp thoại giữa màn hình. Ảnh: `quet-1440x900.png`, `ai-1440x900.png`.

## 4. Camera

| Việc | Quy định |
|---|---|
| Bật | Tự bật khi mở trang nếu `navigator.permissions.query({name:'camera'})` = `granted`. Nếu `prompt`: hiện khung camera tối với một nút "Bật camera" ở giữa (một chạm, đúng một lần). |
| Quét liên tục | Không cần chạm giữa các món. Xem 4.1. |
| Ẩn tab / khóa máy | Nghe `visibilitychange`: ẩn thì dừng track, hiện lại thì bật lại. Bản nháp chưa có. |
| Rời trang | Dừng mọi track (bản nháp đã làm đúng khi unmount). |
| Đèn pin | Chỉ hiện nút khi `track.getCapabilities().torch` có. Không bắt buộc cho bản đầu. |
| Thư viện | Ưu tiên `BarcodeDetector` gốc (Chrome Android có sẵn, nhanh, không tải thêm); thiếu thì mới tải `@zxing/browser` (bản nháp đang luôn tải ZXing). |

### 4.1 Vòng đời một lần quét (thay cho nút "Quét tiếp")

Bản nháp: `ScanEventGate` khóa sau mỗi mã và chỉ mở lại khi bấm "Quét tiếp". Đã kiểm chứng: 3 khung hình của 2 sản phẩm khác nhau chỉ nhận 1 (`verify.mjs`, mục 1). Như vậy mỗi món tốn thêm một chạm.

Đề xuất (giữ nguyên ý tưởng "mỗi lần quét có chủ đích chỉ thêm 1"):

```
state: READY ──mã X hợp lệ──► ADDED(X, t0)
ADDED(X):
  - cùng mã X tiếp tục xuất hiện  → bỏ qua (không thêm, không bíp)
  - mã Y ≠ X                       → thêm Y ngay
  - không thấy mã nào ≥ 700 ms     → READY (cùng X có thể thêm lại)
  - vẫn thấy X sau 2,5 s liên tục  → vẫn bỏ qua (tránh tự cộng khi để hàng nằm yên)
```

- Muốn bán 5 gói cùng loại: quét 1 lần rồi bấm + (hoặc quét – rút ra – quét lại). Không bao giờ tự cộng chỉ vì camera nhìn lâu.
- Mỗi lần thêm: một tiếng bíp ngắn (Web Audio, 60 ms, tạo sau chạm đầu tiên để qua chính sách autoplay) + `navigator.vibrate?.(40)` nếu có. iOS Safari không có rung: chỉ bíp và nhấp nháy viền xanh. Không phát lại cho cùng khung hình.
- Mỗi sự kiện mang `orderKey`; kết quả đến muộn của đơn cũ thì bỏ (bản nháp đã làm cho mã vạch, cần làm thêm cho AI, xem 6.4).

## 5. Phản hồi khi quét (dòng trạng thái trên camera)

Một dòng, góc trên trái camera. Không dùng banner lớn bên ngoài camera.

| Tình huống | Chữ | Màu | Tự ẩn |
|---|---|---|---|
| Camera sẵn sàng | Sẵn sàng quét | tối + chấm xanh | — |
| Vừa thêm | ✓ Đã thêm {tên ngắn} · ×{SL} | xanh lá | 1,5 s |
| Đang nhận diện ảnh | Đang nhận diện… | tối | khi xong |
| Mã chưa gắn | Mã mới · chọn sản phẩm | cam | khi đóng bảng |
| Mã đọc lỗi (sai checksum) | Mã chưa rõ, đưa lại gần | cam | 2 s |
| AI không tìm được | Không nhận ra. Tìm tên bên dưới | cam | 3 s |
| AI lỗi / quá giờ | Nhận diện lỗi. Thử lại hoặc tìm tên | cam | 3 s |
| Mất mạng | Đang offline · vẫn quét được mã đã lưu | cam | khi có mạng |
| Camera bị từ chối | thay khung camera bằng một dòng: "Camera chưa được cho phép · Thử lại" | trắng | — |

Ảnh: `denied-390x844.png`. Không hiện lỗi quyền camera thành khối lớn như bản nháp.

Dòng vừa thêm trong đơn nháy nền xanh nhạt 1 lần và được cuộn vào tầm nhìn.

## 6. Xác nhận sản phẩm

### 6.1 Mã đã gắn và đã kiểm tra

Tự thêm, không hỏi (giữ điều kiện của Codex: GTIN hợp lệ, có ánh xạ, sản phẩm đang bán, ĐVT không đổi).

### 6.2 Mã mới (chưa gắn)

Bảng nổi "Mã mới {mã}" (ảnh `unknown-390x844.png`):
- Ô tìm có con trỏ sẵn. Nếu AI đã đọc được thương hiệu thì điền sẵn.
- Mỗi kết quả là một nút cao 64 px: tên hiển thị, thẻ ĐVT + dung tích, giá bán (hoặc "Chưa có giá").
- **Chạm một kết quả = gắn mã + thêm vào đơn.** Bản nháp tách làm hai nút ("Gắn mã đã quét" rồi "Thêm"), và gắn mã xong không thêm hàng.
- Hai nút phụ: "Bỏ qua" (đóng bảng, không gắn, không thêm) và "Nhận diện ảnh" (chụp khung hiện tại gửi AI).

Sửa ánh xạ sai (ADMIN, cần lý do ≥ 8 ký tự theo quy tắc của Codex): chỉ nằm trong bảng sửa dòng (6.5), không hiện ô nhập lý do trong danh sách kết quả tìm kiếm.

### 6.3 Nhận diện ảnh (AI)

Bảng "Đây là sản phẩm nào?" (ảnh `ai-390x844.png`):
- Tối đa 3 ứng viên, sắp theo điểm nhưng **không hiện điểm, không hiện "độ tin cậy"**.
- Mỗi ứng viên: tên hiển thị tiếng Việt, thẻ ĐVT, dung tích, vị/biến thể; bên phải là giá bán thực tế.
- Không bao giờ tự thêm kết quả AI, kể cả khi chỉ có 1 ứng viên (bản nháp đã đúng).
- Hai nút dưới: "Chụp lại", "Tìm tên".
- Không hiện khối "Thông tin đọc được" (thương hiệu · loại · vị). Người bán không cần đọc nó.
- Nếu ảnh có mã vạch đọc được và người bán chọn ứng viên: gắn mã như 6.2 (một chạm).

### 6.4 Kết quả đến muộn

Mỗi yêu cầu AI giữ `orderKey` lúc chụp. Khi kết quả về:
- `orderKey` khác đơn hiện tại (đơn đã hoàn tất) → bỏ kết quả, không mở bảng.
- Người dùng đã đóng bảng / chụp lại → huỷ yêu cầu cũ bằng `AbortController` (bản nháp có abort khi unmount nhưng không gắn `orderKey`).

### 6.5 Sửa một dòng (sửa nhận diện sai)

Chạm vào tên dòng → bảng "Sửa dòng" (ảnh `line-390x844.png`): số lượng lớn (nút 52 px), giá bán, "Đổi sang sản phẩm khác" (mở tìm tên, thay sản phẩm nhưng giữ số lượng), "Bỏ khỏi đơn".

## 7. Đơn hàng

Một dòng = 62 px (ảnh `quet-390x844.png`):

```
[Tên hiển thị (1 dòng, cắt …)            ] [ − | 2 | + ]
[10.000 × lon                     20.000 ]
```

- Bên trái: tên; dưới là "đơn giá × ĐVT" và thành tiền canh phải.
- Bên phải: bộ tăng giảm 40 px. Khi SL = 1, nút − thành 🗑 (bỏ dòng, có "Hoàn tác" 4 giây thay vì hộp xác nhận).
- Chạm vào số lượng → bàn phím số để gõ trực tiếp. Ô số lượng cho phép tạm thời để trống khi đang gõ (bản nháp báo lỗi "Số lượng phải từ 1 đến 999" ngay khi xoá chữ số để gõ lại).
- Chưa có giá: thay đơn giá bằng nhãn cam "⚠ Nhập giá"; chạm mở bảng giá.
- Giá dưới tối thiểu: đơn giá màu cam kèm ⚠; trong bảng giá/bảng sửa dòng ghi rõ "Giá dưới mức tối thiểu ({giá tối thiểu})". Không chặn hoàn tất.
- **Không** hiện "Giá vốn tham khảo" trên từng dòng (bản nháp có). Giá nhập chỉ hiện nhỏ trong bảng giá, và chỉ với ADMIN.
- Cùng sản phẩm quét lại: cộng vào dòng có cùng `product_id` + ĐVT + đơn giá (giữ quy tắc của Codex trong `cart.js`).

## 8. Giá bán

Ba con số tách bạch:

| | Ở đâu | Ai thấy |
|---|---|---|
| Giá nhập mới nhất | dòng nhỏ trong bảng giá | ADMIN |
| Giá tối thiểu `ceil(C / 0,985 / 1000) × 1000` | dòng gợi ý trong bảng giá; dùng để cảnh báo | mọi người |
| Giá bán thực tế | trên dòng hàng, cộng vào tổng | mọi người |

Dùng lại `calculateMinimumSellingPrice` / `getProductPricing` trong `src/lib/pricingPolicy.js`. Không tính lại ở chỗ khác.

### 8.1 Vấn đề lớn nhất của bản nháp: không có giá bán thực tế

Danh mục lấy từ `queryPriceBook()` chỉ có `purchase_price` và `minimum_selling_price`; không có cột hay bảng nào lưu giá bán thực tế. Kết quả (đã kiểm chứng, `verify.mjs` mục 2–3): **mọi dòng của mọi đơn** bắt đầu không có giá, phải gõ giá rồi bấm thêm "Xác nhận giá" mới hoàn tất được.

Đề xuất:
1. Lưu giá bán thực tế theo nhóm sản phẩm (khóa = `priceGroupIdOf()` trong `productGroups.js`), có người sửa và thời điểm, có lịch sử. Cần một migration riêng (phần việc của Codex hoặc sau khi Codex bàn giao).
2. Món đã có giá lưu → thêm vào đơn với giá đó, coi là đã xác nhận. Không còn nút "Xác nhận giá".
3. Món chưa có giá → bảng nhập giá (ảnh `price-390x844.png`): ô số lớn có dấu chấm ngăn nghìn, bàn phím số (`inputMode="numeric"`), 4 nút gợi ý (giá tối thiểu và 3 mức tròn phía trên), ô "Lưu làm giá bán của sản phẩm này" bật sẵn. **Bấm "Xong" = xác nhận.**
4. Sửa giá trong một đơn (giảm giá cho khách quen) → mặc định chỉ áp dụng cho đơn này (ô "Lưu làm giá bán" tắt sẵn khi sửa giá đã có).
5. Không dùng `suggested_retail_price` cũ. Không dùng giá tối thiểu làm giá bán.

Ô giá dùng định dạng của `VndInput` (dấu chấm ngăn nghìn); bản nháp hiện số trơn `10000`.

## 9. Hoàn tất đơn

Thanh cuối màn hình có một nút chính duy nhất:

| Trạng thái đơn | Nút |
|---|---|
| Trống | (ẩn thanh) |
| Còn món chưa có giá | nhãn cam "{n} món chưa có giá"; chạm → mở bảng giá của món đầu tiên |
| Sẵn sàng | "Hoàn tất ✓" (xanh) |
| Đang lưu | "Đang lưu…" (mờ, khóa mọi thao tác sửa đơn) |
| Lỗi mạng / quá giờ | dòng đỏ "Mất mạng, đơn chưa lưu. Đơn vẫn được giữ." + nút "Lưu lại" (gửi lại đúng khóa idempotency) |
| Thành công | màn hình "Đã lưu đơn" |

- Chỉ báo thành công khi RPC trả `order_id` (bản nháp đúng). "already_completed" cũng là thành công.
- Màn hình thành công (ảnh `done-390x844.png`): ✓, tổng tiền lớn, "9 món · 14:32 · Mã đơn 7F3A", nút "Đơn mới" lớn. Quét mã ngay lúc này cũng tự bắt đầu đơn mới (không cần chạm). Không ghi "biên nhận nội bộ, không phải hóa đơn thuế" mỗi lần; câu đó đặt một lần ở trang "Đơn gần đây".
- "Đơn gần đây": danh sách 20 đơn trong ngày (giờ, số món, tổng), chỉ đọc. Không cộng vào S1A.
- Không thêm thanh toán điện tử, hóa đơn điện tử, trừ tồn kho.

## 10. Phục hồi lỗi

| Lỗi | Hành vi |
|---|---|
| Camera bị từ chối / không có | Dòng một hàng thay khung camera; tìm tên vẫn dùng bình thường |
| Mất mạng khi quét | Mã đã gắn vẫn thêm được (danh mục + ánh xạ đã tải). AI tắt, nút chụp mờ, trạng thái "Đang offline" |
| Mất mạng khi hoàn tất | Giữ đơn (localStorage, đã có), khóa sửa, nút "Lưu lại" |
| Tải lại trang giữa chừng | Khôi phục đơn nháp (đã có trong `restoreCheckoutDraft`) |
| Sản phẩm vừa bị ẩn | Đánh dấu dòng đó đỏ "Ngừng bán · bỏ hoặc đổi"; không chặn cả đơn bằng một câu chung |
| Giá nhập vừa đổi (`CHECKOUT_PRICE_BOOK_CHANGED`) | Xem mục A3 phần kỹ thuật: không nên chặn đơn |

## 11. Tiêu chí chấp nhận UX

1. Đơn 5 món đã có giá và mã đã gắn: ≤ 3 chạm, 0 lần gõ.
2. Món đầu tiên của một sản phẩm chưa có giá: ≤ 2 chạm thêm (mở bảng giá, Xong) nếu chọn giá gợi ý.
3. Ở 390×844 thấy cùng lúc: camera, ô tìm, ≥ 4 dòng hàng, tổng tiền, nút Hoàn tất. Ở 360×640: ≥ 3 dòng.
4. Tổng tiền chỉ xuất hiện một chỗ trên màn hình.
5. Không có đoạn văn > 1 dòng trên màn hình chính.
6. Cùng một mã nằm yên trước camera 5 giây chỉ thêm 1 lần và bíp 1 lần.
7. Hai sản phẩm khác nhau quét liên tiếp: cả hai được thêm, không chạm gì.
8. Kết quả AI về sau khi đơn đã hoàn tất: không mở bảng, không thêm gì.
9. Bấm Hoàn tất 2 lần nhanh: 1 đơn trong DB.
10. Không cuộn ngang ở 360, 375, 390, 430, 768, 1440.
11. Mọi nút ≥ 40 px; nút chính ≥ 52 px; nút chính trong vùng ngón cái (nửa dưới màn hình).
12. Bàn phím số mở khi nhập giá/số lượng; bảng nổi không bị bàn phím che (dùng `visualViewport`).
13. Rời trang hoặc khóa màn hình: đèn camera tắt trong ≤ 1 giây.
14. Nhân viên STAFF không thấy giá nhập.

## 12. Kịch bản kiểm thử đầu-cuối

Dữ liệu: bản sao danh mục thật (chỉ đọc), giá và đơn là dữ liệu giả, Supabase giả lập. Camera: luồng video giả (`--use-fake-device-for-media-stream` + `--use-file-for-fake-video-capture` với ảnh mã vạch EAN-13). Ghi rõ "camera giả lập"; kiểm thử trên điện thoại thật làm riêng.

| # | Kịch bản | Bước | Kỳ vọng |
|---|---|---|---|
| A | Nhiều món khác nhau | quét Coca, Hảo Hảo, Sữa TH | 3 dòng, tổng đúng, 3 bíp, 0 chạm |
| B | Nhiều cái cùng loại | quét Hảo Hảo, bấm + 4 lần | 1 dòng ×5; để hàng nằm yên 5 s không cộng thêm |
| C | Mã đã gắn | quét mã đã gắn | tự thêm, không hỏi |
| D | Mã hỏng → AI | che mã, bấm chụp | bảng ứng viên, chọn 1 → thêm |
| E | AI ra nhiều món giống nhau | Cosy Marie 272g / 144g / dừa | 3 ứng viên phân biệt bằng ĐVT, dung tích, vị; không có điểm |
| F | Nhận nhầm rồi sửa | chọn 144g thay vì 272g → chạm dòng → Đổi sản phẩm | dòng đổi tên, giữ SL |
| G | Giá dưới tối thiểu | nhập 8.000 khi tối thiểu 9.000 | ⚠ cam, chữ "Giá dưới mức tối thiểu", vẫn hoàn tất được; DB `below_minimum = true` |
| H | Thêm bằng tên | gõ "dau an" | thấy Dầu ăn Tường An, chạm = thêm |
| I | Từ chối camera | chặn quyền | dòng một hàng, tìm tên dùng được |
| J | Mất mạng | offline rồi Hoàn tất | đơn giữ nguyên, "Lưu lại"; online → Lưu lại → 1 đơn |
| K | Hoàn tất rồi đơn mới | Hoàn tất → quét ngay | đơn mới bắt đầu, đơn cũ không bị cộng thêm |
| L | AI về muộn | chụp, hoàn tất trước khi AI trả | kết quả bị bỏ, không mở bảng |

## 13. Ghi chú kỹ thuật cho Codex (đã kiểm chứng trên bản nháp chưa commit)

Mức độ: **A** = cần sửa trước khi dùng thật; **B** = nên sửa; **C** = nhỏ.

| # | Mức | File | Vấn đề | Đề xuất |
|---|---|---|---|---|
| A1 | A | `lib/quickCheckout/repository.js`, `priceBook.js` | Không có nguồn giá bán thực tế: mọi dòng phải gõ giá + bấm "Xác nhận giá" | Bảng giá bán theo nhóm sản phẩm (mục 8.1) |
| A2 | A | `lib/quickCheckout/scanEventGate.js` | Khóa sau mỗi mã, phải bấm "Quét tiếp"; mã sai checksum cũng khóa | Vòng đời 4.1 (tự mở lại khi mã rời khung / mã khác) |
| A3 | A | migration `complete_quick_checkout_order` | Ném `CHECKOUT_PRICE_BOOK_CHANGED` khi vừa nhập hóa đơn mua hàng mới trong lúc bán. Lỗi này nằm trong danh sách "từ chối dứt khoát" nên đơn bị mở khóa và người bán phải tải lại danh mục rồi bấm lại, ngay trước mặt khách | Không chặn: máy chủ tự ghi nguồn giá nhập mới nhất vào snapshot (đã tính sẵn `v_latest_source_*`), tính `below_minimum` theo giá mới; client chỉ cảnh báo nếu chênh |
| A4 | A | `pages/QuickCheckout.jsx` (`recognizeImage`) | Kết quả AI không gắn `orderKey`; về sau khi hoàn tất đơn vẫn mở danh sách ứng viên và gán `pendingBarcode` cho đơn mới | Gắn `orderKey`, bỏ kết quả lệch (mục 6.4) |
| B1 | B | `QuickCheckout.jsx` `confirmMapping` | Gắn mã xong không thêm hàng; cần thêm một chạm "Thêm" | Một chạm = gắn + thêm |
| B2 | B | `QuickCheckout.jsx` | Camera không dừng khi ẩn tab / khóa màn hình | `visibilitychange` |
| B3 | B | `QuickCheckout.jsx` scan handler | `addProductToCart` có thể ném lỗi (`QUANTITY_LIMIT`, `CART_LINE_LIMIT`) bên trong hàm cập nhật của `setDraft`, làm lỗi render thay vì hiện thông báo | Kiểm tra trước, hoặc bắt lỗi ngoài updater |
| B4 | B | `QuickCheckout.jsx` | Ô số lượng `type=number` báo lỗi ngay khi xoá để gõ lại | Cho phép rỗng khi đang gõ, kiểm tra khi rời ô |
| B5 | B | `QuickCheckout.jsx` | Hiện "Giá vốn tham khảo" trên từng dòng cho cả STAFF, khách nhìn thấy | Chỉ trong bảng giá, chỉ ADMIN |
| B6 | B | `QuickCheckout.jsx` | Tổng tiền hiện 2 lần (khối tối + thanh dưới); thanh dưới đặt `bottom-14` chồng tab bar, không có safe-area | Mục 3.1 |
| B7 | B | `cameraScanner.js` | Luôn tải ZXing; `@zxing/library` được import nhưng không khai báo trong `package.json` (chỉ có nhờ phụ thuộc gián tiếp) | Ưu tiên `BarcodeDetector`; khai báo phụ thuộc nếu giữ |
| B8 | B | `cart.js` / `money.js` | Có hai `parseVnd`/`formatVnd` khác nhau (`lib/money.js` và `lib/quickCheckout/money.js`) | Dùng chung một chỗ |
| C1 | C | `QuickCheckout.jsx` | Danh sách ứng viên AI hiện khối "Thông tin đọc được" | Bỏ |
| C2 | C | `QuickCheckout.jsx` | Banner thành công có câu "biên nhận nội bộ, không phải hóa đơn thuế" mỗi lần | Đặt một lần ở "Đơn gần đây" |

Những phần đã đúng và nên giữ: khóa idempotency + fingerprint ở máy chủ; giữ đơn khi lỗi mạng và gửi lại cùng khóa; snapshot tên/ĐVT/giá nhập trên từng dòng; không ghi `sales_tickets` / S1A; AI chỉ trả thuộc tính, không trả ID hay giá; luôn cần người xác nhận ứng viên AI; loại dòng chiết khấu bằng `isSellableCatalogProduct`; công thức giá tối thiểu trong SQL khớp `pricingPolicy.js` (`ceil(C × 200 / 197 000) × 1000`); kiểm tra GTIN cả client và máy chủ; giới hạn tần suất gọi AI. Toàn bộ 161 test của bản nháp đạt khi chạy trên bản sao.
