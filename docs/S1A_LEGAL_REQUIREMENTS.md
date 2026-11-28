# S1A_LEGAL_REQUIREMENTS.md — Yêu cầu pháp lý cho sổ S1a-HKD của Hải Kiều

> Ngày rà soát pháp lý gần nhất: **28/11/2026**. Người rà soát: Claude (AI), cần kế toán xác nhận các mục đánh dấu ⚠.
> Phạm vi: hộ kinh doanh tạp hóa Hải Kiều, một địa điểm, bán lẻ hàng hóa, doanh thu năm dự kiến **không vượt 1 tỷ đồng**.
> Mã nguồn dùng các con số pháp lý duy nhất từ `src/lib/taxPolicy.js`.

## 0. Cách đọc tài liệu

Mỗi yêu cầu được xếp loại:

| Loại | Ý nghĩa |
|---|---|
| **A. BẮT BUỘC THEO LUẬT** | Văn bản pháp luật đang có hiệu lực yêu cầu, áp dụng cho Hải Kiều |
| **B. BẮT BUỘC CÓ ĐIỀU KIỆN** | Chỉ bắt buộc khi xảy ra điều kiện (ví dụ vượt ngưỡng doanh thu) |
| **C. QUY TẮC NỘI BỘ** | Quyết định của hộ / của ứng dụng, **không** phải yêu cầu của luật |
| **D. CẢI TIẾN TÙY CHỌN** | Tính năng giúp làm việc dễ hơn |

### Cách xác minh nguồn

| Văn bản | Cách đọc | Trạng thái |
|---|---|---|
| TT 152/2025/TT-BTC | Đọc toàn bộ 14 trang PDF có chữ ký số trên vanban.chinhphu.vn (bản scan, đọc bằng mắt) | Đã đối chiếu bản gốc |
| NĐ 68/2026/NĐ-CP | Đọc Điều 3, 4, 5, 7, 8, 9, 10, 12, 17, 18 trong PDF gốc trên datafiles.chinhphu.vn | Đã đối chiếu bản gốc |
| NĐ 141/2026/NĐ-CP | Đọc Điều 1–4 trong PDF gốc | Đã đối chiếu bản gốc |
| TT 18/2026/TT-BTC (sửa bởi TT 50/2026, hợp nhất VBHN 24/2026) | Trang metadata chính phủ + bài đăng lại trên cổng tỉnh Hà Tĩnh + bài giải thích trên xaydungchinhsach.chinhphu.vn. **Chưa đọc được nội dung mẫu 01/TKN-CNKD** (PDF là ảnh scan) | ⚠ Một phần |
| NĐ 254/2026/NĐ-CP (hóa đơn điện tử) | Bản tin EY, VOV. Chưa đọc văn bản gốc | ⚠ Nguồn thứ cấp |
| Luật sửa đổi Luật Thuế TNDN, Thuế SDĐ phi NN, Thuế TNCN (thông qua 20/11/2026) | Báo chí (vietnamfinance, kenh14). Chưa có số hiệu chính thức | ⚠ Nguồn thứ cấp |

Không coi dự thảo là luật có hiệu lực. Các blog thương mại chỉ dùng để đối chiếu chéo.

---

## 1. Văn bản và hiệu lực

| Văn bản | Ban hành | Hiệu lực | Nội dung liên quan | Nguồn chính thức |
|---|---|---|---|---|
| Thông tư 152/2025/TT-BTC | 31/12/2025 | 01/01/2026 (Điều 8 khoản 1); bãi bỏ TT 88/2021/TT-BTC (Điều 8 khoản 2) | Hướng dẫn kế toán HKD: tổ chức kế toán, sổ S1a, S2a–S2e, S3a, lưu trữ | https://vanban.chinhphu.vn/?docid=216533&pageid=27160&typegroupid=6 |
| Nghị định 68/2026/NĐ-CP | 05/03/2026 | 05/03/2026 | Chính sách thuế và quản lý thuế HKD | https://chinhphu.vn/?classid=1&docid=217111&orggroupid=2&pageid=27160 |
| Nghị định 141/2026/NĐ-CP | 29/04/2026 | **01/01/2026** (Điều 3) | Đổi "500 triệu đồng" thành "01 tỷ đồng" ở NĐ 68; viết lại khoản 5 Điều 8 (hóa đơn điện tử); chuyển tiếp hoàn thuế (Điều 4) | https://vanban.chinhphu.vn/?docid=217960&pageid=27160 |
| Thông tư 18/2026/TT-BTC | 05/03/2026 | 05/03/2026 | Hồ sơ, thủ tục quản lý thuế HKD; Mẫu 01/TKN-CNKD, 01/CNKD, 01/BK-STK | https://chinhphu.vn/?docid=217174&pageid=27160 |
| Thông tư 50/2026/TT-BTC | 13/05/2026 | 13/05/2026 | Sửa đổi TT 18/2026 | https://chinhphu.vn/?docid=218092&pageid=27160 |
| VBHN 24/2026/VBHN-BTC | đăng 12/08/2026 | (văn bản hợp nhất) | Hợp nhất TT 18, TT 50, TT 89/2026 | https://xaydungchinhsach.chinhphu.vn/quy-dinh-ve-ho-so-thu-tuc-quan-ly-thue-voi-ho-kinh-doanh-ca-nhan-kinh-doanh-119260812153118737.htm |
| Nghị định 254/2026/NĐ-CP | 30/06/2026 | 01/07/2026 | Hóa đơn, chứng từ điện tử (thay NĐ 123/2020) | ⚠ bản tin EY, VOV |

Luật Kế toán 88/2015/QH13 (sửa đổi 2024), Luật Quản lý thuế 108/2025/QH15, Luật Thuế TNCN 109/2025/QH15, Luật Thuế GTGT 48/2024/QH15 (sửa bởi 149/2025/QH15) là căn cứ của TT 152 và NĐ 68 (theo phần "Căn cứ" của hai văn bản). Ứng dụng không trích trực tiếp các luật này.

**Thay đổi gần nhất đã kiểm tra (đến 28/11/2026):** Quốc hội thông qua ngày 20/11/2026 luật sửa đổi Luật Thuế TNDN, Thuế SDĐ phi nông nghiệp, Thuế TNCN, hiệu lực 01/01/2027, nâng ngưỡng **lựa chọn phương pháp tính thuế** từ 3 tỷ lên 10 tỷ (từ kỳ tính thuế 2027). Theo các bài báo, luật này **không đổi ngưỡng 1 tỷ** miễn GTGT/TNCN, không đổi hạn 31/01 và sổ sách của hộ dưới ngưỡng. ⚠ Cần xác nhận lại khi có số hiệu và văn bản chính thức.

---

## 2. Bảng yêu cầu

### R1. Sổ doanh thu bán hàng hóa, dịch vụ (Mẫu S1a-HKD) — **A**

- **Căn cứ:** TT 152/2025/TT-BTC, Điều 4 khoản 1 (mẫu sổ) và khoản 2 (phương pháp ghi sổ); hiệu lực 01/01/2026.
- **Áp dụng cho:** hộ, cá nhân kinh doanh **không chịu thuế GTGT, không phải nộp thuế TNCN** (tiêu đề Mục 1 và Điều 4), tức doanh thu năm từ 1 tỷ đồng trở xuống (R3).
- **Nội dung luật:** sổ dùng để ghi doanh thu bán hàng hóa, dịch vụ làm căn cứ kê khai, xác định có thuộc diện chịu thuế GTGT, TNCN hay không. Cột A ghi ngày tháng; cột B ghi diễn giải, **"có thể ghi theo từng nghiệp vụ phát sinh hoặc theo định kỳ"**; cột 1 ghi số tiền.
- **Mẫu (đọc từ bản gốc trang 3):** góc trái "HỘ, CÁ NHÂN KINH DOANH:…", "Địa chỉ:…", "Mã số thuế:…"; góc phải "Mẫu số S1a-HKD", "(Kèm theo Thông tư số 152/2025/TT-BTC ngày 31 tháng 12 năm 2025 của Bộ trưởng Bộ Tài chính)"; tên sổ "SỔ DOANH THU BÁN HÀNG HÓA, DỊCH VỤ"; "Địa điểm kinh doanh:…"; "Kỳ kê khai:…"; "Đơn vị tính:"; bảng 3 cột Ngày tháng / Diễn giải / Số tiền với dòng mã cột A / B / 1; dòng "Tổng cộng"; "Ngày … tháng … năm …", "NGƯỜI ĐẠI DIỆN HỘ KINH DOANH/ CÁ NHÂN KINH DOANH", "(Ký, ghi rõ họ tên, đóng dấu (nếu có))".
- **Ứng dụng:** `src/components/s1a/SoS1aHKD.jsx` + `src/lib/s1aBook.js` (một mô hình dùng chung cho xem, in A4 / lưu PDF và Excel). Kỳ: tháng, quý, năm.
- **Dữ liệu:** `sales_tickets.sale_date`, `total_amount`, `notes`; `business_profiles.business_name`, `address`, `tax_code`.
- **Tiêu chí chấp nhận:** đủ mọi dòng chữ của mẫu; dòng theo thứ tự ngày; tổng = tổng các dòng; tiếng Việt hiển thị đúng; tiêu đề bảng lặp lại mỗi trang in; khung ký không bị tách trang; không in menu, nút, ghi chú màn hình; không tạo chữ ký giả.
- **Kiểm chứng:** test `tests/s1aTax.test.js` (thứ tự, tổng, trùng ngày, Excel); in thử PDF nhiều trang bằng Chromium; mở file .xlsx bằng openpyxl và LibreOffice.

### R2. Một dòng doanh thu mỗi ngày — **C**

- TT 152 cho phép ghi **theo từng nghiệp vụ hoặc theo định kỳ**; luật không bắt buộc đúng một dòng mỗi ngày.
- Hải Kiều chọn ghi **một tổng mỗi ngày** (đã có ràng buộc `sales_tickets_sale_date_key`). Đây là quy tắc nội bộ, hợp lệ vì là cách ghi "theo định kỳ".

### R3. Ngưỡng doanh thu 1 tỷ đồng/năm — **A** (để xác định chế độ)

- **Căn cứ:** NĐ 68/2026 Điều 3 khoản 1 (GTGT) và Điều 4 khoản 1 (TNCN), cụm "500 triệu đồng" được NĐ 141/2026 Điều 1 khoản 1 sửa thành "01 tỷ đồng"; NĐ 141 hiệu lực **01/01/2026** (Điều 3).
- **Câu chữ:** "có mức doanh thu năm **từ** 01 tỷ đồng **trở xuống**" → không chịu GTGT, không nộp TNCN; "**trên** 01 tỷ đồng" → chịu thuế. Vậy **đúng 1.000.000.000 đ vẫn thuộc diện không chịu thuế**.
- **Ứng dụng:** `taxPolicy.js` (`annualRevenueThreshold: 1_000_000_000`, `thresholdInclusive: true`, `thresholdState`): `below` / `reached` / `exceeded`.
- **Kiểm chứng:** test biên 999.999.999 / 1.000.000.000 / 1.000.000.001.
- **Năm khác:** năm 2027 trở đi dùng lại quy định 2026 và hiện "chưa xác minh cho năm này"; năm 2025 trở về trước (thuế khoán) không có quy định trong ứng dụng.

### R4. Doanh thu tính ngưỡng — **A** (định nghĩa), **C** (cách ứng dụng tính)

- **Căn cứ:** NĐ 68/2026 Điều 5 khoản 1: doanh thu là toàn bộ tiền bán hàng, cung ứng dịch vụ… **không phân biệt đã thu tiền hay chưa**, không gồm chiết khấu thương mại, giảm giá. Hộ có nhiều địa điểm khai chung một hồ sơ (Điều 8 khoản 4 điểm b).
- **Ứng dụng:** doanh thu năm = tổng `sales_tickets.total_amount` trong năm dương lịch, một dòng mỗi ngày (không cộng trùng). Không cộng hóa đơn VAT đầu vào, không cộng vốn góp hay tiền gửi ngân hàng.
- **Giới hạn được nói rõ trên màn hình:** chỉ gồm doanh thu đã ghi trong Hải Kiều; tiền chuyển khoản, QR, địa điểm khác phải được ghi vào hoặc cộng khi kê khai.

### R5. Thông báo doanh thu thực tế năm (Mẫu 01/TKN-CNKD), hạn 31/01 năm sau — **A**

- **Căn cứ:** NĐ 68/2026 Điều 8 khoản 1 điểm a: hộ có doanh thu năm từ ngưỡng trở xuống "thông báo doanh thu thực tế phát sinh trong năm với cơ quan thuế **chậm nhất là ngày 31 tháng 01 của năm dương lịch tiếp theo**". Điều 17 khoản 4 điểm b: hộ có doanh thu 2025 dưới ngưỡng thông báo doanh thu **năm 2026** theo điểm a khoản 1 Điều 8. Mẫu 01/TKN-CNKD theo TT 18/2026 Điều 4 (cổng Hà Tĩnh).
- **Cho năm 2026:** hạn **31/01/2027**.
- **Ngoại lệ:** hộ mới ra kinh doanh (NĐ 68 Điều 9 khoản 1: bắt đầu trong 6 tháng đầu năm thì thông báo doanh thu 6 tháng đầu chậm nhất 31/7, và cả năm chậm nhất 31/01 năm sau) — ứng dụng hiển thị ghi chú, không tự tính.
- **Ứng dụng:** trang **Thuế năm** (`src/pages/ThueNam.jsx`): mẫu, hạn, số ngày còn lại, trạng thái do người dùng chọn (Chưa chuẩn bị / Đã chuẩn bị / Đã nộp / Cần bổ sung) trong bảng `tax_year_filings`; bảng tổng hợp Excel ghi rõ "không phải tờ khai".
- **Không làm:** không tự đánh dấu đã nộp; không gửi gì đến cơ quan thuế; không sinh file tờ khai chính thức (chưa xác minh được định dạng XML của mẫu).
- ⚠ Chưa đọc được các chỉ tiêu của mẫu 01/TKN-CNKD và quy định khai bổ sung trong TT 18/50.

### R6. Khi doanh thu vượt ngưỡng — **B**

- **Căn cứ:** NĐ 68/2026 Điều 8 khoản 1 điểm a đoạn 2: phát sinh doanh thu trên ngưỡng thì **khai thuế, nộp thuế kể từ quý phát sinh doanh thu trên ngưỡng**; Điều 10 khoản 1 điểm a: doanh thu năm đến 50 tỷ khai GTGT **theo quý**; Điều 8 khoản 3 điểm a: hạn nộp hồ sơ khai quý là **ngày cuối cùng của tháng đầu quý sau**. NĐ 141 Điều 1 khoản 2 (khoản 5 Điều 8 NĐ 68): doanh thu năm **trên** 1 tỷ phải dùng hóa đơn điện tử có mã hoặc từ máy tính tiền; hộ có doanh thu năm trước không quá 1 tỷ nhưng trong năm vượt thì **đăng ký trong 30 ngày kể từ ngày cuối của kỳ tính thuế có doanh thu lũy kế trên 01 tỷ**. TT 152 Điều 5 (S2a-HKD) hoặc Điều 6 (S2b–S2e-HKD) thay cho S1a.
- **Ứng dụng:** `thresholdCrossing()` tìm ngày đầu tiên doanh thu lũy kế **vượt** 1 tỷ, quý tương ứng, hạn khai quý dự kiến và hạn đăng ký hóa đơn điện tử dự kiến; trang Thuế năm hiện cảnh báo "Doanh thu đã vượt ngưỡng áp dụng. Vui lòng kiểm tra nghĩa vụ thuế, hóa đơn điện tử và chế độ sổ sách phù hợp".
- **Không làm:** không tự đổi chế độ sổ, không sửa sổ S1a đã ghi, không chặn ghi doanh thu, không gợi ý giảm, hoãn, tách hay giấu doanh thu.
- ⚠ Cách tính thuế TNCN khi vượt ngưỡng (Luật Thuế TNCN 109/2025 Điều 7) và mức giảm 30% (NĐ 398/2026, theo báo chí) chưa được triển khai; cần kế toán.

### R7. Mốc cảnh báo 80% / 90% / 100% — **D**

Mốc hiển thị là lựa chọn giao diện, không phải ngưỡng hay hạn luật định.

### R8. Lưu trữ tài liệu kế toán tối thiểu 5 năm — **A**

- **Căn cứ:** TT 152/2025 Điều 3 khoản 2: "Thời hạn lưu trữ tài liệu kế toán … tối thiểu là 05 năm, đối với thời hạn lưu trữ hóa đơn thì thực hiện theo quy định của pháp luật về thuế". Khoản 1: được lưu bằng phương tiện điện tử hoặc giấy.
- **Ứng dụng:** không có tính năng tự xóa; sổ mọi năm xuất lại được; chốt sổ lưu ảnh chụp (snapshot) sổ tháng; ảnh hóa đơn vẫn ở bucket `invoice-images`; dữ liệu Bảng kê mua vào cũ (localStorage) xuất được JSON ở mục "Lưu trữ dữ liệu cũ".
- **Ghi chú:** sao lưu cơ sở dữ liệu phụ thuộc gói Supabase; chủ hộ nên định kỳ in/lưu PDF sổ năm.

### R9. Sổ kế toán thêm / sửa mẫu phải ghi tên sổ, ngày lập, họ tên, chữ ký — **A** (khi tự thêm sổ)

- **Căn cứ:** TT 152 Điều 3 khoản 3.
- **Ứng dụng:** sổ S1a giữ đúng mẫu; khung "Ngày … tháng … năm …" mặc định để trống để ghi tay, hoặc điền ngày lập; dòng ký để trống. Màn hình ghi "Bản do ứng dụng lập, chưa có chữ ký".

### R10. Chốt sổ tháng — **C**

- Không tìm thấy quy định bắt buộc khóa sổ theo tháng cho hộ dùng S1a. Chốt sổ là **kiểm soát nội bộ** chống sửa nhầm (trigger `guard_sales_ticket_closed_period`).
- Màn hình Chốt sổ ghi rõ "quy tắc nội bộ của Hải Kiều, không phải yêu cầu của luật".

### R11. Sửa sai sót sau khi chốt — **C**, tham chiếu **A**

- NĐ 68 Điều 8 khoản 3 điểm e nhắc đến khai bổ sung hồ sơ khai thuế; TT 152 không quy định cách sửa sổ S1a. ⚠ Quy trình khai bổ sung 01/TKN-CNKD cần kế toán xác nhận.
- **Ứng dụng (sau migration):** mở lại tháng đã chốt phải nhập lý do; trigger lưu bản sổ lúc chốt + lý do vào `revenue_audit_log`; mọi thêm/sửa/xóa doanh thu tự ghi số cũ, số mới, thời điểm, người sửa. Không ghi đè im lặng.

### R12. Sổ theo dõi nghĩa vụ thuế khác (S3a-HKD) — **B, hiện không áp dụng**

- **Căn cứ:** TT 152 Điều 7: hộ có hoạt động chịu thuế xuất khẩu, nhập khẩu, tiêu thụ đặc biệt, tài nguyên, bảo vệ môi trường, sử dụng đất thì dùng thêm S3a-HKD.
- Hải Kiều bán lẻ hàng mua lại; thuế TTĐB/BVMT do nhà sản xuất, nhập khẩu nộp. ⚠ Nếu hộ phải nộp thuế sử dụng đất phi nông nghiệp gắn với hoạt động kinh doanh thì cần kế toán xác định. **Không** thêm S3a vào ứng dụng.

### R13. Thông báo tài khoản ngân hàng / ví điện tử (Mẫu 01/BK-STK) — **A** (một lần, và khi thay đổi)

- TT 18/2026 Điều 4 (cổng Hà Tĩnh): hộ thuộc NĐ 68 Điều 17 khoản 4 điểm b thông báo chậm nhất 20/04/2026; hộ mới gửi kèm thông báo doanh thu hoặc tờ khai đầu tiên; thay đổi thì thông báo theo luật quản lý thuế.
- **Ứng dụng:** chỉ là một mục trong danh sách chuẩn bị; không lưu số tài khoản.

### R14. Hóa đơn điện tử khi bán hàng — **B**

- Trên 1 tỷ: bắt buộc (R6). Từ 1 tỷ trở xuống: được đăng ký nếu muốn (NĐ 141 Điều 1 khoản 2, điểm b khoản 5 Điều 8 NĐ 68). NĐ 254/2026 hiệu lực 01/07/2026 thay NĐ 123/2020. ⚠ Các nguồn thứ cấp mâu thuẫn về hóa đơn từ máy tính tiền cho hộ bán lẻ; chưa đọc văn bản gốc.

### R15. Số tiền chính xác — **C** (quyết định của chủ hộ, không trái luật)

- Trước 11/2026 ứng dụng **làm tròn xuống hàng nghìn** khi lưu (`roundToThousands`), ví dụ 23.570.043 → 23.570.000. TT 152 không quy định làm tròn; NĐ 68 Điều 5 định nghĩa doanh thu là **toàn bộ** tiền bán hàng.
- **Ứng dụng:** lưu đúng từng đồng (`ledgerAmount`), hiển thị đúng từng đồng (`formatVnd` chỉ thêm dấu chấm). Ràng buộc DB `sales_tickets_amount_whole_nonneg` (số nguyên đồng, không âm). Dữ liệu cũ **không** bị sửa.
- **Tác động đã đo (28/11/2026, chỉ đọc):** bảng `sales_tickets` có 2 dòng (13/07/2026: 421.412 đ; 14/07/2026: 2.000.000 đ). Dòng 13/07 không tròn nghìn nên được lưu trước khi có quy tắc làm tròn; không dòng nào bị mất tiền do làm tròn trong dữ liệu hiện có. Hai dòng này trông như dữ liệu thử; chủ hộ cần xác nhận.

### R16. Phân biệt 0 đồng / chưa ghi / nghỉ bán — **C**

- Luật không quy định; đây là yêu cầu chính xác số liệu. Ngày chưa ghi **không** được coi là 0 đ; ứng dụng không tự tạo dòng cho ngày thiếu.
- **Ứng dụng:** "Không bán được (0 đ)" lưu một dòng 0 đ với diễn giải "Không phát sinh doanh thu bán hàng ngày …" (có trong sổ); "Nghỉ bán" lưu vào `revenue_day_marks` (không có trong sổ); ngày không có gì là "Chưa ghi". Trạng thái giống nhau trên lịch, sổ, Thuế năm và báo cáo.

### R17. Gỡ Bảng kê mua vào / Tổng hợp mua vào (S2A cũ) — **C**

- Quyết định của chủ hộ. Đây là hai **màn hình quản lý mua hàng** của ứng dụng, **không** phải mẫu S2a-HKD của TT 152 (S2a-HKD là sổ doanh thu cho hộ nộp thuế theo tỷ lệ, Điều 5). Ứng dụng không cho rằng luật đã bỏ S2a-HKD.

---

## 3. So sánh mẫu chính thức và bản ứng dụng in ra

| Thành phần mẫu (TT 152, trang 3) | Bản ứng dụng | Ghi chú |
|---|---|---|
| HỘ, CÁ NHÂN KINH DOANH: … | Có, từ `business_profiles.business_name` | |
| Địa chỉ: … | Có | |
| Mã số thuế: … | Có | |
| Mẫu số S1a-HKD | Có | |
| (Kèm theo Thông tư số 152/2025/TT-BTC ngày 31 tháng 12 năm 2025 của Bộ trưởng Bộ Tài chính) | Có, đúng câu chữ | Bản cũ ghi tắt "Thông tư 152/2025/TT-BTC" |
| SỔ DOANH THU BÁN HÀNG HÓA, DỊCH VỤ | Có | Bản cũ viết "HOÁ" |
| Địa điểm kinh doanh: … | Có, **lấy bằng địa chỉ** | ⚠ `business_profiles` chưa có cột địa điểm riêng; một địa điểm nên dùng địa chỉ |
| Kỳ kê khai: … | "Tháng 11 năm 2026", "Quý IV năm 2026", "Năm 2026" | Bản cũ không có kỳ quý/năm |
| Đơn vị tính: | "Đơn vị tính: đồng" | Bản cũ thiếu |
| Cột Ngày tháng / Diễn giải / Số tiền | Có | |
| Dòng mã cột A / B / 1 | Có | Bản cũ thiếu |
| Tổng cộng | "Tổng cộng" | Bản cũ ghi "TỔNG" |
| Ngày … tháng … năm … | Mặc định để trống (ghi tay) hoặc điền ngày lập do người dùng chọn | Bản cũ tự điền ngày cuối tháng |
| NGƯỜI ĐẠI DIỆN HỘ KINH DOANH/ CÁ NHÂN KINH DOANH | Có | Bản cũ thiếu "/ CÁ NHÂN KINH DOANH" |
| (Ký, ghi rõ họ tên, đóng dấu (nếu có)) | Có | Bản cũ "(Ký, họ tên và đóng dấu nếu có)" |

Khác biệt còn lại: phông chữ, khoảng cách là của trình duyệt; diễn giải mỗi ngày là câu cố định của Hải Kiều; số tiền dùng dấu chấm ngăn cách hàng nghìn.

---

## 4. Việc cần người khác xác nhận

1. ⚠ Kế toán: chỉ tiêu và cách khai bổ sung Mẫu 01/TKN-CNKD (TT 18/50/VBHN 24); có cần gửi kèm sổ S1a không.
2. ⚠ Kế toán: hộ có thuộc diện S3a-HKD (thuế sử dụng đất phi nông nghiệp) không.
3. ⚠ Kế toán/cơ quan thuế: cách hiểu "kỳ tính thuế có doanh thu lũy kế trên 01 tỷ" (quý) để tính hạn đăng ký hóa đơn điện tử.
4. Chủ hộ: hai dòng doanh thu 13/07 và 14/07/2026 là thật hay dữ liệu thử.
5. Chủ hộ: chạy SQL `supabase/migrations/20261128100000_s1a_tax_year_support.sql` để bật Nghỉ bán, lịch sử sửa, ảnh chụp sổ khi chốt, mở lại sổ có lý do, trạng thái nộp.
6. Khi luật thông qua ngày 20/11/2026 có số hiệu và văn bản, rà soát lại `taxPolicy.js` cho năm 2027.
