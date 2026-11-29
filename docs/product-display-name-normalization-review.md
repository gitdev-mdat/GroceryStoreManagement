# Báo cáo rà soát chuẩn hóa tên hiển thị catalog

## Phạm vi và kết quả

Catalog snapshot được đọc ở chế độ chỉ đọc: **653 sản phẩm** (643 active, 10 inactive). Không có thao tác sửa dữ liệu production.

| Kết quả | Số lượng |
| --- | ---: |
| Có đề xuất tên hiển thị, sẵn sàng xem xét | 632 |
| Tên hiện tại đủ rõ, giữ nguyên | 4 |
| Cần người phụ trách xác nhận | 15 |
| Dòng kế toán không phải mặt hàng | 2 |
| **Tổng** | **653** |

Trong 632 đề xuất: 460 chuẩn hóa xác định từ nhãn catalog; 172 có tra cứu web. Bốn tên sạch cũng được giữ nguyên theo chuẩn hóa xác định. Có **115 URL nguồn duy nhất** trong [research-sources.csv](../artifacts/product-display-name-normalization/research-sources.csv). Từng sản phẩm cũng mang nguồn, phương pháp, độ tin cậy và lý do trong CSV/JSON manifest.

## Phân nhóm catalog

| Nhóm | Số lượng |
| --- | ---: |
| Beverages | 68 |
| Cigarettes | 3 |
| Condiments | 106 |
| Household cleaning | 17 |
| Instant noodles | 83 |
| Milk and dairy | 72 |
| Non-product accounting entry | 2 |
| Other grocery products | 55 |
| Personal care | 34 |
| Snacks and confectionery | 213 |

## Va chạm tên hiển thị

Có **58 nhóm** trùng display_name: 45 nhóm cùng đơn vị bán và 13 nhóm khác đơn vị bán. Đây là trường trình bày, không phải khóa duy nhất; đơn vị, loại hàng, vị, khối lượng và quy cách được giữ trên từng dòng manifest. Các tên lặp không chặn ghi và không được dùng để gộp/xóa sản phẩm.

## Ứng viên trùng danh tính

Có **33 nhóm / 68 bản ghi** có tên gốc và đơn vị bán giống nhau sau chuẩn hóa dấu/case. Snapshot không có barcode để kết luận cùng SKU. Báo cáo chỉ đánh dấu để đối chiếu; mọi bản ghi được giữ riêng. Danh sách đầy đủ ở [potential-duplicate-identities.json](./potential-duplicate-identities.json).

## Các trường hợp cần xác nhận

Có 15 trường hợp tên/biến thể/quà khuyến mãi không thể xác định chắc từ nhãn catalog và nguồn công khai. Lý do theo từng SKU nằm trong [manual-review.json](./manual-review.json). Không dùng tên suy đoán để tăng coverage.

## Tệp kiểm tra

- [CSV manifest đầy đủ](./product-display-name-manifest.csv)
- [JSON manifest đầy đủ](./product-display-name-manifest.json)
- [CSV nguồn nghiên cứu (URL → SKU/tên đề xuất)](./research-sources.csv)
- [Danh sách tên cần xác nhận](./manual-review.json)
- [Va chạm display_name](./display-name-collisions.json)
- [Ứng viên trùng danh tính](./potential-duplicate-identities.json)
- [Dòng không phải mặt hàng](./non-products.json)

## Giới hạn

Manifest dựa trên snapshot catalog có sẵn; snapshot chưa có cột display_name. Migration chỉ thêm cột nullable và comment; chưa áp dụng production. Các đề xuất là dữ liệu review, chưa ghi vào catalog.
