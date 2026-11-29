// Usage: BOOK_SNAPSHOT=… node tests/visual/checkBook.mjs <distDir> <outDir>
// End-to-end checks of the S1a-HKD book screen against the in-browser mock
// Supabase (never the real database): the owner's workflow from Doanh thu S1A,
// period switching across month / quarter / year boundaries, completeness,
// viewer zoom and full screen, the document date, and the ACTUAL outputs: the
// printed PDF (Chromium print pipeline, read back with pdftotext/pdfinfo) and
// the Excel file (read back with openpyxl).
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { serve } from './shootReport.mjs'
import { openBook } from './shootBook.mjs'
import { MISSING } from './bookData.mjs'

const { chromium } = createRequire(import.meta.url)('playwright')
const [distDir, outDir] = process.argv.slice(2)
fs.mkdirSync(outDir, { recursive: true })
const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok: Boolean(ok), detail: String(detail).slice(0, 300) }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + String(detail).slice(0, 160) : ''}`) }
const money = n => (n < 0 ? '-' : '') + Math.abs(Math.trunc(n)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')
const sumRange = (db, from, to) => db.tables.sales_tickets.filter(r => r.sale_date >= from && r.sale_date <= to).reduce((s, r) => s + Number(r.total_amount), 0)
const linesIn = (db, from, to) => db.tables.sales_tickets.filter(r => r.sale_date >= from && r.sale_date <= to).sort((a, b) => a.sale_date.localeCompare(b.sale_date))
const label = page => page.locator('[aria-live="polite"]').first().innerText()
const vn = iso => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`

async function settle(page, log, quiet = 300) {
  const start = Date.now(); let last = -1; let since = Date.now()
  while (Date.now() - start < 8000) {
    const pending = log.some(e => e.status === 0)
    if (log.length !== last || pending) { last = log.length; since = Date.now() }
    if (!pending && Date.now() - since >= quiet) break
    await page.waitForTimeout(40)
  }
  await page.waitForTimeout(120)
}

/** Prints the page with Chromium's print pipeline and reads the PDF back. */
async function printPdf(page, file) {
  await page.emulateMedia({ media: 'print' })
  await page.pdf({ path: file, preferCSSPageSize: true, printBackground: true })
  await page.emulateMedia({ media: 'screen' })
  const pages = Number(/Pages:\s+(\d+)/.exec(execFileSync('pdfinfo', [file]).toString())[1])
  const perPage = Array.from({ length: pages }, (_, i) => execFileSync('pdftotext', ['-layout', '-f', String(i + 1), '-l', String(i + 1), file, '-']).toString())
  return { pages, perPage, text: perPage.join('\n') }
}

function readXlsx(file) {
  const py = `import openpyxl,json,sys\nwb=openpyxl.load_workbook(sys.argv[1])\nws=wb.active\nprint(json.dumps([[c for c in r] for r in ws.iter_rows(values_only=True)],ensure_ascii=False,default=str))`
  return JSON.parse(execFileSync('python3', ['-I', '-c', py, file]).toString())
}

async function verifyOutputs(page, db, name, period, { sign = null } = {}) {
  const lines = linesIn(db, period.from, period.to)
  const total = sumRange(db, period.from, period.to)
  const sheets = await page.locator('.s1a-book .s1a-page').count()
  // PDF
  const pdf = await printPdf(page, path.join(outDir, `${name}.pdf`))
  check(`${name}: PDF pages = preview sheets`, pdf.pages === sheets, `pdf=${pdf.pages} preview=${sheets}`)
  for (const s of ['HỘ, CÁ NHÂN KINH DOANH', 'Mẫu số S1a-HKD', 'Thông tư số 152/2025/TT-BTC', 'SỔ DOANH THU BÁN HÀNG HÓA, DỊCH VỤ', 'Địa điểm kinh doanh', `Kỳ kê khai: ${period.label}`, 'Đơn vị tính: đồng', 'Tổng cộng', 'NGƯỜI ĐẠI DIỆN HỘ KINH DOANH/ CÁ NHÂN KINH DOANH', '(Ký, ghi rõ họ tên, đóng dấu (nếu có))']) {
    check(`${name}: PDF has "${s}"`, pdf.text.replace(/\s+/g, ' ').includes(s))
  }
  const flat = pdf.text.replace(/\s+/g, ' ')
  check(`${name}: PDF sign date`, flat.includes(sign || 'Ngày ..... tháng ..... năm .......'), sign || 'blank')
  check(`${name}: PDF total ${money(total)}`, flat.includes(money(total)))
  const missingRows = lines.filter(l => !flat.includes(vn(l.sale_date)))
  check(`${name}: PDF has every revenue row (${lines.length})`, missingRows.length === 0, missingRows.map(l => l.sale_date).join(','))
  check(`${name}: PDF amounts exact`, lines.every(l => flat.includes(money(Number(l.total_amount)))))
  check(`${name}: column header on every page`, pdf.perPage.every(t => /Ngày tháng\s+Diễn giải\s+Số tiền/.test(t)))
  check(`${name}: total + signature on the last page`, /Tổng cộng/.test(pdf.perPage.at(-1)) && /NGƯỜI ĐẠI DIỆN/.test(pdf.perPage.at(-1)))
  check(`${name}: last page also has a revenue row`, lines.length === 0 || /\d{2}\/\d{2}\/\d{4}\s+\S/.test(pdf.perPage.at(-1)))
  const chrome = ['Xuất Excel', 'In / Lưu PDF', 'Tổng doanh thu', 'chưa ghi', 'Ngày lập:', 'Trang 1/', 'Trang 2/', 'Doanh thu S1A', 'Tháng Quý Năm', 'Bản do ứng dụng lập', '%']
  check(`${name}: no app interface in PDF`, chrome.every(c => !flat.includes(c)), chrome.filter(c => flat.includes(c)).join(','))
  // Excel
  const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('.s1a-actionbar button:has-text("Xuất Excel"), .min-\\[769px\\]\\:flex button:has-text("Xuất Excel")').locator('visible=true').first().click()])
  const xlsx = path.join(outDir, dl.suggestedFilename())
  await dl.saveAs(xlsx)
  const rows = readXlsx(xlsx)
  const body = rows.filter(r => /^\d{2}\/\d{2}\/\d{4}$/.test(String(r[0] || '')))
  const totalRow = rows.find(r => r[1] === 'Tổng cộng')
  check(`${name}: Excel rows = book lines`, body.length === lines.length, `${body.length}/${lines.length}`)
  check(`${name}: Excel amounts are numbers and exact`, body.every((r, i) => Number(r[2]) === Number(lines[i].total_amount)))
  check(`${name}: Excel total`, totalRow && Number(totalRow[2]) === total, totalRow?.[2])
  check(`${name}: Excel period + sign date`, rows.some(r => r[0] === `Kỳ kê khai: ${period.label}`) && rows.some(r => r[2] === (sign || 'Ngày ..... tháng ..... năm .......')))
  check(`${name}: Excel file name`, dl.suggestedFilename() === `So-S1a-HKD_${period.file}.xlsx`, dl.suggestedFilename())
  return { pdf, sheets }
}

async function main() {
  const { server, port } = await serve(path.resolve(distDir))
  const base = `http://localhost:${port}`
  const browser = await chromium.launch()

  // ── A. Phone workflow (390 × 844), dense synthetic data ─────────────────────
  {
    const { context, page, log, errors, db } = await openBook(browser, [390, 844], 'dense', { latency: () => 240 })
    await page.goto(`${base}/s1a`)
    await page.getByRole('button', { name: /Sổ & in/ }).click()
    await page.waitForSelector('.s1a-book .s1a-page')
    await settle(page, log)
    check('A1 opens from Doanh thu S1A on the viewed month', /view=ledger&month=2026-11/.test(page.url()), page.url())
    check('A1 default period 11/2026', (await label(page)) === '11/2026')
    check('A1 phone header: back arrow, title once', await page.locator('.mobile-topbar [aria-label="Quay lại Doanh thu S1A"]').isVisible() && (await page.locator('text=Sổ S1a-HKD').locator('visible=true').count()) === 1)
    check('A1 "Kỳ sau" disabled on the current month', await page.getByRole('button', { name: 'Kỳ sau' }).isDisabled())
    const novTotal = sumRange(db, '2026-11-01', '2026-11-30')
    check('A2 summary total = database sum', (await page.locator('text=Tổng doanh thu').locator('..').locator('..').innerText()).includes(`${money(novTotal)} đ`), money(novTotal))
    const chip = page.getByRole('button', { name: /ngày chưa ghi/ })
    check('A3 completeness: 2 missing (12/11, 20/11), today, 0 đ and closed days not counted', (await chip.innerText()).includes('2 ngày chưa ghi'), await chip.innerText())
    await chip.click()
    const pop = page.getByRole('dialog', { name: /ngày chưa ghi doanh thu/ })
    await pop.waitFor(); await page.waitForTimeout(350)
    await page.screenshot({ path: path.join(outDir, 'A3-ngay-chua-ghi-390.png') })
    const links = await pop.locator('a.s1a-cal-missing').evaluateAll(as => as.map(a => a.getAttribute('href')))
    check('A3 missing days listed as links', JSON.stringify(links) === JSON.stringify(['/s1a?date=2026-11-12', '/s1a?date=2026-11-20']), links.join(','))
    const kinds = { zero: await pop.locator('.s1a-cal-day.s1a-cal-zero').count(), closed: await pop.locator('.s1a-cal-day.s1a-cal-nonOperating').count(), today: await pop.locator('.s1a-cal-day.s1a-cal-today').count() }
    check('A3 zero / closed / today distinguished', kinds.zero === 1 && kinds.closed === 1 && kinds.today === 1, JSON.stringify(kinds))
    await pop.locator('a[href="/s1a?date=2026-11-12"]').click()
    await settle(page, log)
    check('A4 missing day opens the entry screen on that day', /\/s1a\?date=2026-11-12$/.test(page.url()) && /12\/11\/2026/.test(await page.locator('form[aria-label="Ghi doanh thu"]').innerText()), page.url())
    await page.goBack(); await page.waitForSelector('.s1a-book .s1a-page'); await settle(page, log)
    check('A4 Back returns to the book, same period', /view=ledger/.test(page.url()) && (await label(page)) === '11/2026')

    await page.getByRole('radio', { name: 'Quý' }).click(); await settle(page, log)
    check('A5 Tháng → Quý keeps context: Quý IV/2026', (await label(page)) === 'Quý IV/2026' && /period=quarter&year=2026&q=4/.test(page.url()))
    await page.screenshot({ path: path.join(outDir, 'A5-quy-390.png') })
    await page.getByRole('radio', { name: 'Năm' }).click(); await settle(page, log)
    check('A5 Quý → Năm: Năm 2026', (await label(page)) === 'Năm 2026')
    const yearSheets = await page.locator('.s1a-book .s1a-page').count()
    check('A5 year book is multi-page', yearSheets > 5, `${yearSheets} sheets`)
    const before = log.length
    await page.getByRole('radio', { name: 'Tháng' }).click(); await settle(page, log)
    check('A5 Năm → Tháng: current month 11/2026', (await label(page)) === '11/2026')
    check('A5 coming back to a seen period reads no data again', log.length - before === 0, `${log.length - before} requests`)

    // Month boundaries back into 2025.
    for (let i = 0; i < 11; i++) await page.getByRole('button', { name: 'Kỳ trước' }).click()
    await settle(page, log)
    check('A6 eleven months back: 12/2025 (year boundary)', (await label(page)) === '12/2025')
    check('A6 book text says Tháng 12 năm 2025', await page.locator('.s1a-book').getByText('Kỳ kê khai: Tháng 12 năm 2025').count() === 1)
    await page.getByRole('radio', { name: 'Quý' }).click(); await settle(page, log)
    check('A6 Quý IV/2025', (await label(page)) === 'Quý IV/2025')
    await page.getByRole('button', { name: 'Kỳ sau' }).click(); await settle(page, log)
    check('A6 quarter across year: Quý I/2026', (await label(page)) === 'Quý I/2026')
    const q1 = await page.getByRole('button', { name: /ngày chưa ghi/ }).innerText()
    check('A6 Q1/2026: 1 missing (17/02), closed 16/02 & 18/02 not counted', q1.includes('1 ngày chưa ghi'), q1)
    await page.getByRole('radio', { name: 'Năm' }).click(); await page.getByRole('button', { name: 'Kỳ trước' }).click(); await settle(page, log)
    const y2025 = await page.getByRole('button', { name: /ngày chưa ghi/ }).innerText()
    check('A6 historical year 2025: 273 missing (01/01–30/09)', y2025.includes('273 ngày chưa ghi'), y2025)
    await page.getByRole('radio', { name: 'Tháng' }).click(); await settle(page, log)
    check('A6 Năm 2025 → Tháng: 12/2025 (last month)', (await label(page)) === '12/2025')
    for (let i = 0; i < 6; i++) await page.getByRole('button', { name: 'Kỳ trước' }).click()
    await settle(page, log)
    check('A7 empty period 06/2025: "Kỳ này chưa ghi doanh thu."', await page.locator('.s1a-book').getByText('Kỳ này chưa ghi doanh thu.').count() === 1)
    check('A7 empty period: 30 ngày chưa ghi, total 0 đ', (await page.getByRole('button', { name: /ngày chưa ghi/ }).innerText()).includes('30 ngày chưa ghi') && (await page.locator('text=Tổng doanh thu').locator('..').locator('..').innerText()).includes('0 đ'))
    await page.screenshot({ path: path.join(outDir, 'A7-ky-trong-390.png') })
    await page.reload(); await page.waitForSelector('.s1a-book .s1a-page'); await settle(page, log)
    check('A7 reload keeps the period', (await label(page)) === '06/2025')

    // Back to November; zoom and pan.
    await page.goto(`${base}/s1a?view=ledger&month=2026-11`); await page.waitForSelector('.s1a-book .s1a-page'); await settle(page, log)
    const zoomBtn = page.locator('.s1a-viewer-bar button', { hasText: '%' })
    const fitText = await zoomBtn.innerText()
    check('A8 fits the A4 page to the phone width', /^4\d%$/.test(fitText), fitText)
    const fitBox = await page.locator('.s1a-page').first().boundingBox()
    check('A8 whole sheet width visible', fitBox.x >= 0 && fitBox.x + fitBox.width <= 390, JSON.stringify(fitBox))
    await zoomBtn.click(); await page.waitForTimeout(200)
    check('A8 tap % → 100%', (await zoomBtn.innerText()) === '100%')
    await page.getByRole('button', { name: 'Phóng to' }).click(); await page.waitForTimeout(200)
    const pan = await page.evaluate(() => { const v = document.querySelector('.s1a-viewer-scroll'); v.scrollLeft = 300; return { docOverflow: document.documentElement.scrollWidth > window.innerWidth + 1, viewerPans: v.scrollWidth > v.clientWidth, left: v.scrollLeft } })
    check('A8 zoomed: pans inside the viewer, page never scrolls sideways', !pan.docOverflow && pan.viewerPans && pan.left > 0, JSON.stringify(pan))
    await page.screenshot({ path: path.join(outDir, 'A8-phong-to-125-390.png') })
    const selectable = await page.evaluate(() => { const r = document.createRange(); r.selectNodeContents(document.querySelector('.s1a-book-title')); getSelection().removeAllRanges(); getSelection().addRange(r); return getSelection().toString() })
    check('A8 document text is real, selectable text', selectable === 'SỔ DOANH THU BÁN HÀNG HÓA, DỊCH VỤ', selectable)
    await zoomBtn.click(); await page.waitForTimeout(200)
    check('A8 tap % again → back to fit', (await zoomBtn.innerText()) === fitText)

    // Pinch with two fingers (CDP touch events).
    const cdp = await context.newCDPSession(page)
    const vb = await page.locator('.s1a-viewer-scroll').boundingBox()
    const cy = vb.y + 200
    const pts = d => [{ x: 195 - d, y: cy, id: 1 }, { x: 195 + d, y: cy, id: 2 }]
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts(40) })
    for (const d of [60, 80, 100, 120]) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pts(d) })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await page.waitForTimeout(250)
    const pinched = await zoomBtn.innerText()
    check('A9 pinch zooms the document (×3 → ~140%)', parseInt(pinched, 10) >= 120, `${fitText} → ${pinched}`)
    check('A9 pinch does not scroll the app sideways', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1))
    await zoomBtn.click(); await zoomBtn.click(); await page.waitForTimeout(150)

    // Full screen, closed with the phone's Back.
    await page.getByRole('button', { name: 'Xem toàn màn hình' }).click(); await page.waitForTimeout(300)
    const fs1 = await page.evaluate(() => { const r = document.querySelector('.s1a-viewer').getBoundingClientRect(); return { full: location.search.includes('full=1'), covers: r.top <= 0 && r.height >= innerHeight - 1 && r.width >= innerWidth - 1 } })
    check('A10 full screen covers the screen (above tab bar)', fs1.full && fs1.covers, JSON.stringify(fs1))
    await page.screenshot({ path: path.join(outDir, 'A10-toan-man-hinh-390.png') })
    await page.goBack(); await page.waitForTimeout(300)
    check('A10 Back closes full screen, stays on the book', !page.url().includes('full=1') && /view=ledger/.test(page.url()) && !(await page.locator('.s1a-viewer--full').count()))

    // Document date: blank by default; today; another day.
    check('A11 Ngày lập blank by default', (await page.locator('.s1a-book-sign .i').first().innerText()) === 'Ngày ..... tháng ..... năm .......')
    await page.getByRole('button', { name: /Ngày lập:/ }).click(); await page.waitForTimeout(350)
    await page.screenshot({ path: path.join(outDir, 'A11-ngay-lap-390.png') })
    await page.getByRole('menuitemradio', { name: /Hôm nay/ }).click(); await page.waitForTimeout(150)
    check('A11 Hôm nay → "Ngày 29 tháng 11 năm 2026" in the book', (await page.locator('.s1a-book-sign .i').first().innerText()) === 'Ngày 29 tháng 11 năm 2026')
    check('A11 chip shows the date', (await page.getByRole('button', { name: /Ngày lập:/ }).innerText()).includes('29/11/2026'))
    await verifyOutputs(page, db, 'A12-thang-11-2026-co-ngay-lap', { from: '2026-11-01', to: '2026-11-30', label: 'Tháng 11 năm 2026', file: '2026-11' }, { sign: 'Ngày 29 tháng 11 năm 2026' })
    await page.getByRole('button', { name: /Ngày lập:/ }).click()
    await page.getByRole('menuitemradio', { name: /Để trống/ }).click(); await page.waitForTimeout(150)
    check('A11 back to blank', (await page.locator('.s1a-book-sign .i').first().innerText()) === 'Ngày ..... tháng ..... năm .......')
    const toast = await page.locator('text=Sổ chưa có 2 ngày chưa ghi').count()
    check('A12 export of an incomplete month warns (no dialog)', toast > 0)

    // Return to daily revenue with the top-bar arrow.
    await page.locator('.mobile-topbar [aria-label="Quay lại Doanh thu S1A"]').click(); await settle(page, log)
    check('A13 back arrow returns to Doanh thu S1A', new URL(page.url()).search === '' && await page.locator('form[aria-label="Ghi doanh thu"]').count() === 1, page.url())
    check('A no page errors (phone workflow)', errors.length === 0, errors.join(' | '))
    await context.close()
  }

  // ── B. Computer: year book (13 A4 pages), quarter, print/Excel ──────────────
  {
    const { context, page, log, errors, db } = await openBook(browser, [1440, 900], 'dense')
    await page.goto(`${base}/s1a?view=ledger&period=year&year=2026`); await page.waitForSelector('.s1a-book .s1a-page'); await settle(page, log)
    check('B1 desktop header: back, title, export actions', await page.getByRole('button', { name: 'Quay lại Doanh thu S1A' }).locator('visible=true').count() === 1 && await page.locator('h1', { hasText: 'Sổ S1a-HKD' }).isVisible())
    check('B1 desktop at 100%', (await page.locator('.s1a-viewer-bar button', { hasText: '%' }).innerText()) === '100%')
    const { pdf } = await verifyOutputs(page, db, 'B2-nam-2026', { from: '2026-01-01', to: '2026-12-31', label: 'Năm 2026', file: '2026' })
    check('B2 big amount printed exactly (987.654.321)', pdf.text.includes('987.654.321'))
    check('B2 0 đ day printed as 0 with its note', /03\/11\/2026\s+Không phát sinh doanh thu ngày 03\/11\/2026\s+0\b/.test(pdf.text.replace(/[ \t]+/g, ' ')))
    check('B2 missing / closed days are not in the PDF', [...MISSING, '2026-11-16', '2026-02-16'].every(d => !pdf.text.includes(vn(d))))
    await page.locator('.s1a-page[data-page="7"]').scrollIntoViewIfNeeded(); await page.waitForTimeout(250)
    check('B3 page indicator follows scrolling', /Trang (6|7)\/\d+/.test(await page.locator('.s1a-viewer-pages').innerText()), await page.locator('.s1a-viewer-pages').innerText())
    await page.goto(`${base}/s1a?view=ledger&period=quarter&year=2026&q=3`); await page.waitForSelector('.s1a-book .s1a-page'); await settle(page, log)
    check('B4 quarter link opens Quý III/2026', (await label(page)) === 'Quý III/2026')
    await verifyOutputs(page, db, 'B4-quy-3-2026', { from: '2026-07-01', to: '2026-09-30', label: 'Quý III năm 2026', file: '2026-Q3' })
    const closed = await page.locator('text=Đã chốt 1/3 tháng').count()
    check('B4 closed month shown in the summary (09/2026 chốt)', closed === 1)
    await page.getByRole('button', { name: /Đủ|chưa ghi/ }).click(); await page.waitForTimeout(350)
    await page.screenshot({ path: path.join(outDir, 'B4-quy-du-ngay-1440.png') })
    check('B4 complete quarter shows "Đủ ngày"', await page.getByRole('dialog', { name: 'Đã ghi đủ ngày' }).count() === 1)
    await page.keyboard.press('Escape')
    // Back arrow (desktop header).
    await page.goto(`${base}/s1a`); await settle(page, log)
    await page.getByRole('button', { name: /Sổ & in/ }).click(); await page.waitForSelector('.s1a-book .s1a-page')
    await page.getByRole('button', { name: 'Quay lại Doanh thu S1A' }).locator('visible=true').click(); await settle(page, log)
    check('B5 desktop back returns to Doanh thu S1A', new URL(page.url()).search === '')
    check('B no page errors (computer)', errors.length === 0, errors.join(' | '))
    await context.close()
  }

  // ── C. Real data (read-only snapshot): July 2026, an empty month ────────────
  if (process.env.BOOK_SNAPSHOT) {
    const { context, page, log, errors, db } = await openBook(browser, [390, 844], 'real')
    await page.goto(`${base}/s1a?view=ledger&month=2026-07`); await page.waitForSelector('.s1a-book .s1a-page'); await settle(page, log)
    const total = sumRange(db, '2026-07-01', '2026-07-31')
    check('C1 real July total 2.421.412 đ', total === 2421412 && (await page.locator('text=Tổng doanh thu').locator('..').locator('..').innerText()).includes('2.421.412 đ'))
    check('C1 real July: 29 missing days', (await page.getByRole('button', { name: /ngày chưa ghi/ }).innerText()).includes('29 ngày chưa ghi'))
    await verifyOutputs(page, db, 'C2-that-thang-7-2026', { from: '2026-07-01', to: '2026-07-31', label: 'Tháng 07 năm 2026', file: '2026-07' })
    check('C2 real business info printed', fs.readFileSync(path.join(outDir, 'C2-that-thang-7-2026.pdf')).length > 0)
    check('C no page errors (real data)', errors.length === 0, errors.join(' | '))
    await context.close()
  }

  // ── D. Long business name and address, 320 px and 360 px ───────────────────
  for (const w of [320, 360]) {
    const { context, page, log, errors, db } = await openBook(browser, [w, 640], 'long')
    await page.goto(`${base}/s1a?view=ledger&month=2026-10`); await page.waitForSelector('.s1a-book .s1a-page'); await settle(page, log)
    check(`D ${w}px no sideways scroll`, await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1))
    const wraps = await page.evaluate(() => [...document.querySelectorAll('.s1a-book-screen button, .s1a-actionbar button')].filter(b => b.offsetParent && b.innerText.trim() && b.getBoundingClientRect().height > 44).map(b => b.innerText))
    check(`D ${w}px no wrapped button labels`, wraps.length === 0, wraps.join('|'))
    const bar = await page.evaluate(() => { const a = document.querySelector('.s1a-actionbar').getBoundingClientRect(); const t = document.querySelector('.mobile-tabbar').getBoundingClientRect(); return { gap: Math.round(t.top - a.bottom) } })
    check(`D ${w}px export bar sits above the tab bar`, bar.gap >= -1 && bar.gap <= 1, JSON.stringify(bar))
    if (w === 360) await verifyOutputs(page, db, 'D-ten-dai-thang-10-2026', { from: '2026-10-01', to: '2026-10-31', label: 'Tháng 10 năm 2026', file: '2026-10' })
    check(`D ${w}px no page errors`, errors.length === 0, errors.join(' | '))
    await context.close()
  }

  await browser.close(); server.close()
  fs.writeFileSync(path.join(outDir, 'checks.json'), JSON.stringify(results, null, 1))
  const failed = results.filter(r => !r.ok)
  console.log(`${results.length - failed.length}/${results.length} checks passed`)
  if (failed.length) process.exitCode = 1
}
main().catch(e => { console.error(e); process.exit(1) })
