# Rà soát chuẩn hóa tên hiển thị catalog

## Phạm vi và kết quả

Snapshot catalog được đọc ở chế độ chỉ đọc: **653 sản phẩm** (643 active, 10 inactive). Không có thao tác sửa dữ liệu production.

| Kết quả | Số lượng |
| --- | ---: |
| Có đề xuất tên hiển thị, sẵn sàng xem xét | 624 |
| Tên hiện tại đủ rõ, giữ nguyên | 4 |
| Cần xác nhận thủ công vì thông tin còn mơ hồ | 22 |
| Dòng kế toán/khuyến mãi không phải mặt hàng | 3 |
| **Tổng** | **653** |

Trong 624 đề xuất sẵn sàng, **417** được chuẩn hóa xác định từ nhãn catalog và **207** được tra cứu nguồn công khai. Bốn tên sạch được giữ nguyên. Có **123 URL nguồn duy nhất** và **149 dòng liên kết nguồn–sản phẩm**, được ghép với product ID và tên đề xuất trong [research-sources.csv](../artifacts/product-display-name-normalization/research-sources.csv). Nguồn, phương pháp, độ tin cậy và lý do của từng sản phẩm cũng nằm trong manifest.

Không thêm thuộc tính không có căn cứ; quy cách thùng chỉ được giữ khi đơn vị bán là thùng. Các tên được kiểm tra theo đơn vị bán để tránh đưa số lượng thùng vào nhãn của một chai, lon, gói hoặc hộp lẻ.

## Phân nhóm catalog

| Nhóm | Số lượng |
| --- | ---: |
| Beverages | 69 |
| Cigarettes | 3 |
| Condiments | 102 |
| Household cleaning | 17 |
| Instant noodles | 86 |
| Milk and dairy | 87 |
| Non-product accounting entry | 3 |
| Other grocery products | 37 |
| Personal care | 37 |
| Snacks and confectionery | 212 |

## Va chạm tên hiển thị

Có **75 nhóm** dùng cùng display name: **61 nhóm** cùng đơn vị bán và **14 nhóm** có nhiều đơn vị bán. Đơn vị được giữ riêng trên từng dòng manifest. Tên lặp không phải lỗi toàn vẹn, không chặn ghi, và không được dùng để gộp hoặc xóa sản phẩm.

## Ứng viên trùng danh tính

Có **33 nhóm / 68 bản ghi** có tên gốc và đơn vị bán giống nhau sau chuẩn hóa dấu/case. Snapshot không có barcode để kết luận chúng là cùng SKU. Báo cáo chỉ đánh dấu để đối chiếu; mọi bản ghi được giữ riêng. Danh sách đầy đủ ở [potential-duplicate-identities.json](../artifacts/product-display-name-normalization/potential-duplicate-identities.json).

## Các trường hợp cần xác nhận

22 sản phẩm còn thiếu căn cứ để chốt nhãn, biến thể, khối lượng hoặc cấu trúc khuyến mãi. Các trường hợp này được tách riêng tại [manual-review.json](../artifacts/product-display-name-normalization/manual-review.json), kèm lý do cụ thể. Các dòng kế toán/khuyến mãi được giữ nguyên trong catalog nhưng loại khỏi ứng viên ghép hàng hóa tại [non-products.json](../artifacts/product-display-name-normalization/non-products.json).

## Tệp kiểm tra

- [CSV manifest đầy đủ](../artifacts/product-display-name-normalization/product-display-name-manifest.csv)
- [JSON manifest đầy đủ](../artifacts/product-display-name-normalization/product-display-name-manifest.json)
- [CSV nguồn nghiên cứu (URL → sản phẩm/tên đề xuất)](../artifacts/product-display-name-normalization/research-sources.csv)
- [Danh sách cần xác nhận thủ công](../artifacts/product-display-name-normalization/manual-review.json)
- [Va chạm display_name](../artifacts/product-display-name-normalization/display-name-collisions.json)
- [Ứng viên trùng danh tính](../artifacts/product-display-name-normalization/potential-duplicate-identities.json)
- [Dòng phi hàng hóa](../artifacts/product-display-name-normalization/non-products.json)

## Giới hạn và trạng thái migration

Snapshot chưa có cột `display_name`. Migration trong PR chỉ thêm cột `display_name text` nullable và comment; chưa được áp dụng vào production. Manifest là dữ liệu review, không phải lệnh ghi dữ liệu. Cần áp dụng migration sau khi chủ sở hữu duyệt thay đổi; sau đó mới có thể áp dụng các tên đã duyệt.

## Kiểm tra tích hợp và giao diện

- `npm test`: **111/111** kiểm thử đạt; gồm phân trang, tìm theo tên gốc/tên hiển thị/SKU, fallback NULL/blank, giữ nguyên product ID khi OCR match, giữ nguyên mô tả nguồn hóa đơn, và update/rollback chỉ trên `display_name` với kiểm tra cạnh tranh.
- `npm run build`: đạt. Build còn cảnh báo Browserslist cũ và chunk lớn hơn 500 kB.
- Đã kiểm tra app thật ở **360×640, 390×844, 768×1024 và 1440×900**. `document.documentElement.scrollWidth` bằng đúng chiều rộng viewport ở cả bốn cỡ. Ở tablet, bảng giá có vùng cuộn ngang bên trong; trang không tràn ngang.
- Tìm `7days croissant choco` trả về đúng một sản phẩm; đơn vị `Cái`, giá nhập 8.600đ và giá gợi ý 9.900đ vẫn nguyên. Nút VAT nguồn mở đúng hóa đơn và đánh dấu đúng dòng sản phẩm. Màn sửa chỉ hiện ô tên hiển thị; tên gốc, SKU và đơn vị được trình bày dạng thông tin nguồn. Không lưu hay sửa dữ liệu trong lần kiểm tra.
- Schema hiện tại chưa có `display_name` (PostgREST trả lỗi cột chưa tồn tại). Ứng dụng đã thử lại truy vấn chỉ với các trường cũ và tiếp tục hoạt động bằng tên gốc. Vì chưa chạy migration, lần xem trình duyệt này xác nhận fallback và luồng giao diện; tên đề xuất chỉ xuất hiện sau khi migration được chủ sở hữu duyệt và áp dụng.
- Chạy migration **hai lần** trên PGlite PostgreSQL WASM cô lập: đạt; xác nhận cột nullable `text`, comment, giá trị NULL cho sản phẩm cũ, cùng dữ liệu danh tính và khóa ngoại không đổi. Môi trường này không thay thế kiểm thử trên PostgreSQL server thật.

Ảnh chụp thực tế ở bốn viewport đã được ghi nhận trong phiên kiểm tra trình duyệt của Codex. Schema chưa migration nên các ảnh danh mục dùng tên gốc theo fallback, không giả lập dữ liệu đã được ghi.

## Triển khai sau khi duyệt

1. Chủ sở hữu review/merge PR và áp dụng migration `supabase/migrations/20261128151753_add_product_display_name.sql` trong cửa sổ triển khai được phê duyệt.
2. Lấy snapshot catalog mới sau migration và chạy dry-run để kiểm tra lại danh tính, display name hiện có và số lượng trước mọi lần ghi.
3. Chỉ áp dụng manifest đã duyệt với project ref và môi trường không-production khớp chính xác; lưu backup và report của script. Khi production rollout được phê duyệt riêng, lặp lại quy trình theo runbook nội bộ. Rollback chỉ phục hồi giá trị `display_name` do lần apply ghi và bỏ qua mọi xung đột/dữ liệu đã được sửa thủ công.
