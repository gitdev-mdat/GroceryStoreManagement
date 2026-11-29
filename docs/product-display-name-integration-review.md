# Báo cáo: tích hợp tên hiển thị sản phẩm và kiểm tra độc lập PR #5

Ngày 29/11/2026. Nhánh: `claude/project-thread-39zf2g`, dựng trên commit mới nhất của PR #5 (`7fedf84`). Không sửa nhánh của Codex, không merge, không deploy, không áp migration lên production. Production chỉ được đọc một lần (đếm cột) để xác nhận mức độ của lỗi số 2.

## 1. Tóm tắt

Phần giao diện của PR #5 **đã có** trong commit hiện tại (nhận định cũ "thiếu tích hợp giao diện" không còn đúng). Tuy vậy, kiểm tra độc lập tìm ra **2 lỗi nghiêm trọng** trong code của Codex, cả hai đã sửa trên nhánh của tôi:

| # | Lỗi | Ảnh hưởng thực tế | Đã sửa |
|---|-----|-------------------|--------|
| 1 | Bộ nhận diện OCR chặn 3 dòng "chiết khấu / tích lũy doanh số" (`NON_PRODUCT_CATALOG_ENTRY`) | Hóa đơn có dòng chiết khấu NDFC hoặc "Tích lũy doanh số - KC" **không lưu được**: hộp chọn sản phẩm không có lựa chọn nào, bấm "tạo mới" cũng bị chặn lại. Trước PR, 2 dòng này khớp đúng ID cũ. | Khôi phục hành vi cũ của bộ nhận diện; việc loại dòng chiết khấu khỏi danh mục bán chuyển sang hàm riêng `isSellableCatalogProduct` (dùng cho Quick Checkout). |
| 2 | Lưu tên hiển thị gửi `product_code=eq.` (chuỗi rỗng) thay vì `is.null` | Production có **642/653 sản phẩm** không có SKU (`product_code IS NULL`). Với các sản phẩm này, bấm Lưu luôn báo "Tên hiển thị đã thay đổi ở phiên khác" và không lưu được. Lỗi tương tự ở "Chỉnh danh tính". | Bảng giá giữ thêm bản sao danh tính gốc (`identity`, NULL vẫn là NULL) để làm điều kiện chống ghi đè. |

Ngoài ra: sau khi "chỉnh danh tính", màn hình đọc lại từ bộ nhớ đệm nên vẫn hiện tên cũ. Lỗi này đã sửa.

## 2. Tình trạng tích hợp giao diện

- **Tra cứu giá**: ưu tiên `display_name`, tên trống thì dùng `product_name`. Danh sách nay **sắp theo tên đang hiển thị** (trước đây sắp theo tên nhà cung cấp nên thứ tự nhìn như lộn xộn).
- **Tìm kiếm**: tìm theo tên hiển thị, tên gốc và SKU, không cần gõ dấu. Logic cũ vẫn giữ: mỗi sản phẩm chỉ chuẩn hóa một lần.
- **Trước khi chạy migration**: app tự đọc lại không kèm cột `display_name` (đúng 1 lần thử lại), vẫn chạy bằng tên gốc. Ô sửa tên chuyển sang chỉ đọc kèm một dòng giải thích ngắn, không gửi lệnh ghi nào.
- **Hóa đơn đã nhập**: hiển thị tên mới, dòng phụ rút gọn thành "Tên gốc: …".
- Không thêm thư viện quản lý state. Không gửi request riêng cho từng sản phẩm: mở danh mục chỉ tốn 4 request REST cố định.

## 3. Cải tiến UI/UX

- **Hộp sửa tên** (trên điện thoại mở từ dưới lên): chỉ có một ô "Tên hiển thị", con trỏ đặt sẵn vào ô, Enter để lưu. Bên dưới là một dòng "Tên gốc trên hóa đơn: …" và nút "Dùng tên gốc". Lưu tên trùng với tên gốc hoặc để trống thì ghi `NULL`, nhờ vậy không còn bản sao cũ của tên gốc. Lưu khi không đổi gì thì không gửi request. Sau khi lưu chỉ cập nhật đúng dòng đó, không tải lại cả 650 sản phẩm.
- **Sửa nâng cao** ("Sửa mã, ĐVT, tên gốc"): vẫn giữ, nằm tách riêng ở chân hộp thoại.
- **Thẻ sản phẩm**: không lặp tên gốc trên mọi thẻ. Tên gốc chỉ hiện khi (a) có từ 2 sản phẩm trở lên trùng tên hiển thị và cùng ĐVT, hoặc (b) kết quả tìm được nhờ tên gốc/SKU. Dòng chiết khấu được gắn nhãn "Chiết khấu, không bán".
- **Desktop**: bỏ cột "Mã SKU" vì 98% sản phẩm không có mã; SKU (nếu có) hiện dưới tên. Cột tên nhờ vậy rộng hơn. Ô giá nhập được căn lại để nút VAT không bị dồn cạnh con số.

## 4. Kiểm tra OCR (không đổi hành vi)

- So sánh bộ nhận diện bản `main` với bản trên nhánh trên **toàn bộ 653 sản phẩm × 4 kiểu dòng hóa đơn = 2.612 trường hợp**. Bản PR #5 gốc lệch 12 trường hợp, tất cả thuộc 3 dòng chiết khấu ở mục 1. Bản đã sửa: **0 lệch**.
- Thêm `display_name` **không làm đổi kết quả** của trường hợp nào (2.612/2.612). Gõ tên mới làm nội dung hóa đơn cũng không bị khớp nhầm vào sản phẩm.
- Mọi sản phẩm đang dùng có tên + ĐVT là duy nhất đều khớp đúng ID của chính nó (test `catalogOcrRegression`).

## 5. Kết quả kiểm thử

- `npm test`: **122/122 đạt**, gồm 11 test mới.
- `npm run build`: đạt.
- Kiểm tra trình duyệt thật (`tests/visual/checkCatalog.mjs`): **81/81 đạt**. Dữ liệu là bản chụp danh mục thật (653 ID và tên gốc), còn giá và hóa đơn là dữ liệu giả. Mọi request Supabase đều chạy vào bản giả lập, các host khác bị chặn. Các phần đã kiểm tra: tải danh mục, hiển thị tên mới, quay về tên gốc, tìm không dấu, tìm theo tên gốc, tìm theo SKU, sửa tên (PATCH chỉ chứa `display_name`; ID, tên gốc, ĐVT, SKU, giá và lịch sử giữ nguyên), "Dùng tên gốc", mở VAT nguồn (đúng hóa đơn và đúng dòng), lịch sử giá, tab Đã ẩn, ẩn sản phẩm, chế độ trước migration, không cuộn ngang ở 360/390/768/1440.
- Ảnh chụp: thư mục `haikieu-catalog/screenshots/` (31 ảnh, kèm `results.json`).

## 6. Chất lượng dữ liệu tên đề xuất (Codex nên sửa trong manifest)

Tôi không sửa manifest. Mỗi dòng dưới đây ghi ID, tên đề xuất hiện tại và tên nên dùng.

**Chưa được chuẩn hóa nhưng vẫn đánh dấu READY:**
- `455d7f22-ef69-4e52-a81b-10770b8cfaa0` "Kinh Đô banh quy dua 405grx10 tui" → "Bánh quy Kinh Đô dừa 405g"
- `806a605c-c4e5-4fa8-8354-4ea1029e91c3` "Kinh Đô banh quy mut nho 405grx10 tui" → "Bánh quy Kinh Đô mứt nho 405g"
- `8e2c07bf-7d6b-45e3-83a7-8d015fb656f0` "Cosy banh quy marie 272gx16 hop" → "Bánh quy Marie Cosy 272g"
- `679b18e8-b23f-487c-bf66-f02b2d95592d` "Cosy marie banh quy 336grx10h" → "Bánh quy Marie Cosy 336g"
- `5357c017-16c4-4542-ae77-3f1413cfafb0` "Lu banh quy bo thap cam 320grx12ht atm" → "Bánh quy bơ LU thập cẩm 320g"
- `a316c61f-0f91-4c71-acd9-699ba4043293` "AFC lúa mì 215.6grx16" (đứng đầu danh sách, xem ảnh 01) → "Bánh cracker AFC lúa mì 215,6g"
- `54a5c1f5-c3d0-4064-81f2-559ce2066551` "Xx bk heo hầm hạt sen ca 21*50" và `98a46ded-173e-41ba-86eb-8f668ae7d135` "Xúc xích bé khoẻ … ca 21*50" → "Xúc xích Bé Khỏe heo hầm hạt sen 21g x 50 cây" (cùng kiểu với `2aa19b7f`)
- `bb920d42-f706-4beb-a906-e851c6bd5578` "Thạch t hợp kq 910g/gói x 08 gói /thung)" (thiếu ngoặc mở, viết tắt chưa giải) → cần xác nhận rồi đặt "Thạch tổng hợp … 910g x 8 gói"
- `59428aed-bca9-47dc-94d6-01cffbcc5f01` "Trà bí đao gold", ĐVT Thùng → "Trà bí đao Gold (thùng)", nên thêm quy cách thùng

**Thùng hay đơn vị lẻ, kích cỡ:**
- `2a80d758-157f-4d99-a5de-df85dfb6b523` ĐVT **Thùng** nhưng tên "Xúc xích heo 18g" đọc như một cây → "Xúc xích tiệt trùng heo 18g (thùng 3,6kg)"
- `00468c3e-8555-4ad6-bca3-bf11266f5e9b` ĐVT **Kg** nhưng tên ghi "500g" → kiểm tra lại ĐVT hoặc bỏ "500g"
- `2f48488b-48d6-4e79-b776-b5af21f70068` mất khối lượng (gốc "2hộpx1.3kg X 1KG") → "Kẹo mút Alpenliebe dâu kem túi 1kg"
- Mentos đào `35de22eb…`, `54ba06b7…`, `a07b5ba0…` và Mentos nho `51725854…`, `574523f2…`, `e4420ce9…`: 3 tên giống hệt nhau cùng ĐVT Hộp, trong khi quy cách gốc khác nhau (12×12×1,75g so với 12×1,7g). Nên giữ quy cách trong tên.

**Biến thể / loại hàng:**
- `20791fb3-9232-437f-8f86-1b911a6cb212`, `c4ab6588…` gốc là "Mì **LY** Handy" mà tên đề xuất ghi "Mì **trộn** Handy" → "Mì ly Handy Hảo Hảo tôm chua cay"
- `90260a2e-f400-4f00-8461-427e7923bdc1`, `9792a5e4…` gốc "siêu mềm **bơ sữa**" thì đề xuất "ổ sữa" → "Bánh mì tươi Kinh Đô siêu mềm bơ sữa 55g"
- `8f3cf3f6-1f9a-4d59-a020-a9a01623954a` "Lẩu thái 280GR" bị thêm thương hiệu "Cholimex" mà nhãn gốc không có → chỉ giữ nếu có hóa đơn chứng minh

**Không nhất quán giữa các bản ghi cùng loại:** `7144f6d4…` "C’est Bon sợi thịt gà 5 cái" so với `5b3fdb9c…` "C’est Bon vị gà 5P"; `d93bb77d…` "Huggies Skin Care size XL" thiếu "32 miếng" (bản size L có ghi 36 miếng); `76590249…` "Kẹo AL Jelly…" so với `e2981fe3…` "Kẹo dẻo AL Jelly…"; `2f440145…` "1l" nên viết "1L".

**Trùng tên hiển thị:** 66 nhóm / 144 bản ghi trùng cả tên lẫn ĐVT. Phần lớn là cùng một hàng bị ghi thành nhiều bản do OCR (ví dụ 3 bản Bánh mì Kinh Đô chà bông `09dc5792`, `21bfd719`, `b177b5a3`). Giao diện đã phân biệt được các thẻ này, nhưng **không gộp**; việc gộp do chủ nhà quyết định.

## 7. Chuẩn bị cho Quick Checkout (chưa làm, chỉ ghi điều kiện cần)

1. **ID ổn định**: đạt, UUID không đổi khi sửa tên.
2. **Chưa có cột mã vạch**, và chỉ 11/643 sản phẩm có SKU. Nhận diện bằng camera phải dựa vào hình ảnh + tên, nên cần bảng `product_barcodes` (một sản phẩm có thể có nhiều mã).
3. **Thùng và đơn vị lẻ**: 152 sản phẩm bán theo Thùng/Két/Lốc/Khay, nhưng không có quan hệ "1 thùng = N cái". Bán lẻ tại quầy cần đơn vị cơ sở và hệ số quy đổi.
4. **Giá**: hiện chỉ có "giá bán gợi ý" (tính từ giá nhập), chưa có **giá bán thực tế** do chủ nhà xác nhận. Quick Checkout không nên dùng giá gợi ý làm giá bán.
5. **Bản ghi trùng** (33 nhóm danh tính, 66 nhóm tên hiển thị) phải được gộp hoặc gom nhóm trước. Nếu không, bộ nhận diện sẽ trả về nhiều ứng viên giống hệt nhau.
6. **Dòng chiết khấu**: dùng `isSellableCatalogProduct()` để loại khỏi danh sách ứng viên. Tuyệt đối không chặn trong bộ nhận diện hóa đơn.
7. **ĐVT chưa thống nhất**: có 37 cách ghi, gộp chữ hoa/thường còn 31 (Chai/chai, Hộp/HỘP, "ca"). Một sản phẩm có ĐVT rỗng (`b592bcd8`).

## 8. Việc còn chờ

- Codex chưa có commit mới sau `7fedf84`. Khi Codex đẩy commit cuối, tôi sẽ fetch, so sánh, gộp vào nhánh này và chạy lại toàn bộ kiểm thử.
- Các tên ở mục 6 cần Codex sửa trong manifest (hoặc 22 trường hợp cần xác nhận thủ công).

## 9. Hướng dẫn gộp với PR #5

Nhánh này = PR #5 (`7fedf84`) + các sửa đổi ở trên. Có 2 cách gộp: merge PR của tôi vào nhánh Codex, hoặc merge PR #5 trước rồi merge PR này. Các file có thể đụng nhau với Codex: `src/lib/productResolver.js`, `src/lib/productImport.js`, `src/lib/nonProductCatalogEntries.js`, `tests/productResolver.test.js`, `src/pages/TraCuuGia.jsx`. Nếu Codex sửa lại logic `NON_PRODUCT` trong bộ nhận diện, giữ bản của nhánh này (đã có test chứng minh).

## 10. Khuyến nghị triển khai production

1. Merge code trước, **chưa cần migration**: app chạy bằng tên gốc như hiện nay (đã kiểm tra).
2. Áp migration `20261128151753_add_product_display_name.sql` (chỉ thêm 1 cột nullable, an toàn, chạy lại nhiều lần không sao).
3. Chạy dry-run script của Codex, sửa các tên ở mục 6, rồi mới ghi tên vào DB và giữ file backup để có thể hoàn tác.
4. Thử nhanh trên điện thoại: tìm một sản phẩm, sửa tên, mở VAT nguồn, nhập một hóa đơn có dòng chiết khấu.
