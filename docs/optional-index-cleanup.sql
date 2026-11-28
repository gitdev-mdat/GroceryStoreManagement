-- TÙY CHỌN, CHƯA CHẠY. Không bắt buộc cho bản tăng tốc 2026.11.
-- Đo ngày 28/11/2026 trên production: mọi truy vấn của app chạy 0,1–2 ms trong
-- cơ sở dữ liệu; độ trễ người dùng thấy là do đường mạng (~244 ms/lượt).
-- Các lệnh dưới đây chỉ dọn dẹp, lợi ích hiện tại gần như bằng 0.

-- 1) Hai index trùng với ràng buộc UNIQUE đã có (cùng cột, cùng kiểu btree):
--    sales_tickets_sale_date_key  đã phủ  sale_date
--    unique_period                đã phủ  period_month
drop index if exists public.idx_sales_tickets_sale_date;
drop index if exists public.idx_closed_periods_period_month;

-- 2) Khóa ngoại price_history.invoice_id chưa có index (Supabase advisor báo).
--    Dùng khi mở chi tiết một hóa đơn và khi xóa hóa đơn. Hiện 1.025 dòng nên
--    quét tuần tự chỉ ~0,35 ms; nên thêm khi bảng lớn lên vài chục nghìn dòng.
create index if not exists idx_price_history_invoice_id on public.price_history (invoice_id);
