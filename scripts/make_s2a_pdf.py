# Synthetic S2a-HKD revenue book (test data only), laid out per docs/PDF_FORMAT_SPECIFICATION.md
import sys
from reportlab.pdfgen import canvas
from reportlab.lib.pagesizes import A4, landscape
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
pdfmetrics.registerFont(TTFont('DV', '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'))
out, month, year = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
groups = [
  ('Nhóm Hóa mỹ phẩm & Tẩy rửa', [529000, 420000, 610000, 380000, 455000]),
  ('Nhóm Đồ dùng gia đình & Tiện ích', [646000, 580000, 0, 720000, 300000]),
  ('Nhóm Thực phẩm đóng gói & Đồ uống', [175000, 0, 890000, 640000, 512000]),
  ('Nhóm hàng hóa tươi sống', [0, 0, 0, 0, 0]),
]
days = [1, 2, 3, 4, 5]
fmt = lambda n: f"{n:,}".replace(',', '.')
c = canvas.Canvas(out, pagesize=landscape(A4))
W, H = landscape(A4)
y = H - 40
def line(x, text, size=9):
    c.setFont('DV', size); c.drawString(x, y, text)
line(40, 'Tên đơn vị: TẠP HÓA HẢI KIỀU (DỮ LIỆU THỬ)'); y -= 14
line(40, 'Địa chỉ: Thôn 10, Quảng Tín, Lâm Đồng'); y -= 14
line(40, 'Mã số thuế: 000000000000'); y -= 14
line(300, 'SỔ DOANH THU BÁN HÀNG HÓA, DỊCH VỤ', 11); y -= 14
line(340, f'Kỳ báo cáo: Tháng {month:02d} năm {year}'); y -= 22
for gi, (gname, amounts) in enumerate(groups, 1):
    if y < 80: c.showPage(); y = H - 40
    line(40, gname); y -= 14
    stt = 0
    for d, a in zip(days, amounts):
        if a == 0: continue
        stt += 1
        ds = f'{d:02d}/{month:02d}/{year}'
        line(44, str(stt)); line(72, ds); line(160, f'{d:02d}/BL'); line(241, ds)
        line(341, f'Bán lẻ {gname} cho khách hàng cá nhân'[:60], 7)
        line(628, '1%'); line(720, fmt(a)); y -= 13
    line(341, f'Tổng cộng ({gi})'); line(720, fmt(sum(amounts))); y -= 18
line(341, 'Tổng cộng'); line(720, fmt(sum(sum(a) for _, a in groups))); y -= 14
line(40, 'Người đại diện hộ kinh doanh'); y -= 14
c.save()
print(out, sum(sum(a) for _, a in groups))
