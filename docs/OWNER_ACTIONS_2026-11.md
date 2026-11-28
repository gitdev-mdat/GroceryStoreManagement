# Việc chủ hộ cần làm khi phát hành bản 2026.11

Nhánh này **chưa** chạm vào cơ sở dữ liệu thật. Mọi thay đổi đã được thử trên
một bản Supabase cục bộ với dữ liệu giả. Làm theo thứ tự dưới đây.

## 1. Chạy 3 migration (bắt buộc, theo đúng thứ tự)

| File | Làm gì | An toàn với dữ liệu hiện có? |
|---|---|---|
| `20261128090000_reconcile_invoice_image_schema.sql` | Ghi lại cột `invoices.image_url` và bucket `invoice-images` vốn đã có trên production nhưng chưa có migration. | Có. Chỉ thêm khi chưa có (`IF NOT EXISTS`). |
| `20261128091000_s1a_daily_revenue_integrity.sql` | Mỗi ngày chỉ một dòng doanh thu (unique `sale_date`), `sale_date` bắt buộc, chặn ghi/sửa/xóa vào tháng đã chốt ở mức cơ sở dữ liệu. | Có. Migration tự dừng nếu đang có ngày trùng. Ngày 28/11/2026 production có 2 dòng, không trùng, 0 tháng đã chốt. |
| `20261128092000_invoice_atomic_save.sql` | Hàm `save_invoice`, `delete_invoice`, `update_invoice_header`, `refresh_active_prices`: lưu/xóa/sửa hóa đơn trong một giao dịch. | Có. Chỉ thêm hàm, không sửa dữ liệu. |

```bash
supabase link --project-ref <mã dự án>
supabase db push        # chạy 3 migration trên
```

Ứng dụng mới **cần** migration thứ 3 để lưu hóa đơn. Nếu web được triển khai
trước khi chạy migration, màn hình nhập hóa đơn sẽ báo "Máy chủ chưa được cập
nhật chức năng lưu hóa đơn mới" thay vì lưu dở dang.

## 2. Chuyển khóa Gemini lên máy chủ

```bash
supabase secrets set GEMINI_API_KEY=<khóa Gemini>
supabase functions deploy ocr-invoice
```

Sau khi quét thử một hóa đơn thành công, **xóa** biến `VITE_GEMINI_API_KEY`
khỏi nơi host web (Vercel/Netlify...) rồi build lại. Khi biến này còn, khóa vẫn
nằm trong mã web và ai mở trang cũng lấy được. Nên tạo khóa Gemini mới vì khóa
cũ đã từng bị lộ trong mã web.

## 3. (Tùy chọn, cần chủ hộ duyệt) Sửa giá nhập hiện hành cũ

Kiểm tra chỉ-đọc ngày 28/11/2026 trên production:

- 121 sản phẩm có **nhiều hơn một** giá đang dùng.
- 16 sản phẩm có giá đang dùng **không phải** lần nhập mới nhất.
- 34 dòng giá đang dùng có giá **0 đ**.

Lỗi này do cách lưu cũ (nhập hóa đơn cũ ghi đè giá mới, xóa hóa đơn không trả
lại giá trước). Code mới không tạo thêm lỗi này, nhưng **không tự sửa** dữ liệu
cũ. Quy tắc mới: giá đang dùng = dòng MUA có giá > 0 của hóa đơn có ngày mới
nhất. Sản phẩm chỉ có dòng giá 0 sẽ hiện "Chưa có" giá nhập.

Xem trước những gì sẽ đổi (chỉ đọc):

```sql
with ranked as (
  select ph.id, ph.product_id, ph.is_active_price,
         row_number() over (partition by ph.product_id
                            order by ph.import_date desc, ph.created_at desc, ph.id desc) as rn
  from price_history ph
  where ph.row_type = 'MUA' and ph.unit_price_after_vat > 0
)
select
  (select count(*) from price_history p
     where p.is_active_price and not exists (select 1 from ranked r where r.id = p.id and r.rn = 1)) as se_tat,
  (select count(*) from ranked r where r.rn = 1 and not r.is_active_price) as se_bat;
```

Nếu đồng ý, chạy (một lệnh, trong một giao dịch):

```sql
select refresh_active_prices(array(select id from products));
```

## 4. Việc cần chủ hộ quyết định

- **Nhập sổ cũ từ PDF**: đã hoàn thiện theo `docs/PDF_FORMAT_SPECIFICATION.md`
  (mỗi ngày một dòng doanh thu, tổng các nhóm hàng). Đã thử với file PDF giả
  dựng theo tài liệu (`scripts/make_s2a_pdf.py`), **chưa** thử với file thật
  `BCT_Thang1.pdf`. Nên thử một tháng thật trước khi dùng rộng.
- **Doanh thu theo tháng** (nhập một số cho cả tháng) đã bị bỏ: sổ S1A ghi theo
  ngày, mỗi ngày một dòng. Một số cho cả tháng sẽ phải dồn vào một ngày, làm sai
  sổ ngày và lịch thiếu ngày. Nếu vẫn cần, cần quyết định cách chia trước.
- **Chốt sổ không có mở lại** trong ứng dụng. Nếu chốt nhầm, cần xóa dòng tháng
  đó trong bảng `closed_periods` bằng SQL.
- **Bảng kê mua vào / Tổng hợp tháng (S2A cũ)** và **Tồn kho đầu năm** vẫn đọc
  dữ liệu lưu trong trình duyệt (localStorage), không phải Supabase. Đã giữ
  nguyên, chuyển vào nhóm "Khác".
