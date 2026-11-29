// Usage: node tests/visual/checkRefinements.mjs <distDir> <outDir>
// Interaction checks for the UI simplification pass, against the mock Supabase
// (synthetic data, never the real database).
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { installMockSupabase, seedData, sessionFor, PROJECT_REF } from '../perf/mockSupabase.mjs'

const { chromium } = createRequire(import.meta.url)('playwright')
const [distDir, outDir = 'shots'] = process.argv.slice(2)
fs.mkdirSync(outDir, { recursive: true })
const TODAY = '2026-11-28'
const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok: Boolean(ok), detail }); console.error(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`) }

function serve(dir) {
  const server = http.createServer((req, res) => {
    let file = path.join(dir, decodeURIComponent(new URL(req.url, 'http://x').pathname))
    if (!file.startsWith(dir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dir, 'index.html')
    const ext = path.extname(file)
    res.writeHead(200, { 'content-type': ext === '.js' ? 'text/javascript' : ext === '.css' ? 'text/css' : 'text/html' })
    fs.createReadStream(file).pipe(res)
  })
  return new Promise(resolve => server.listen(0, () => resolve({ server, port: server.address().port })))
}

async function open(browser, base, route, { width = 390, height = 844 } = {}) {
  const db = seedData({ today: TODAY })
  db.tables.closed_periods.push({ id: 'cp1', period_month: '2026-09', created_at: '2026-10-05T00:00:00Z' })
  db.tables.business_profiles = [{ id: 'bp-1', business_name: 'Hộ kinh doanh thử', tax_code: '0000000000', address: 'Địa chỉ thử', owner_name: 'Chủ hộ (thử)' }]
  Object.assign(db.tables, { revenue_day_marks: [], tax_year_filings: [], revenue_audit_log: [] })
  const log = []
  const errors = []
  const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block', isMobile: width < 768, hasTouch: width < 768 })
  await installMockSupabase(context, { db: db.tables, userId: db.userId, log, latency: () => 30 })
  await context.addInitScript(([key, value, fixed]) => {
    localStorage.setItem(key, value)
    const RealDate = Date
    const offset = new RealDate(fixed).getTime() - RealDate.now()
    class FixedDate extends RealDate { constructor(...a) { super(...(a.length ? a : [RealDate.now() + offset])) } static now() { return RealDate.now() + offset } }
    globalThis.Date = FixedDate
  }, [`sb-${PROJECT_REF}-auth-token`, JSON.stringify(sessionFor(db.userId)), `${TODAY}T09:00:00+07:00`])
  const page = await context.newPage()
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
  page.on('pageerror', e => errors.push(String(e)))
  page.on('dialog', d => d.accept())
  await page.goto(`${base}/${route}`)
  await page.waitForLoadState('networkidle').catch(() => {})
  await page.waitForTimeout(500)
  return { context, page, db, log, errors }
}
const body = (page) => page.evaluate(() => document.body.innerText)

async function main() {
  const { server, port } = await serve(path.resolve(distDir))
  const base = `http://localhost:${port}`
  const browser = await chromium.launch()

  // S1A: no description on screen, still stored on save; short statuses.
  {
    const { context, page, db, log, errors } = await open(browser, base, 's1a')
    let text = await body(page)
    check('S1A no auto description on screen', !/Diễn giải|theo bảng kê/.test(text))
    check('S1A missing day says "Chưa ghi doanh thu"', /Chưa ghi doanh thu/.test(text))
    check('S1A amount label "Doanh thu trong ngày"', /Doanh thu trong ngày/.test(text) && !/Tổng doanh thu trong ngày/.test(text))
    await page.click('button[aria-label^="04/11/2026:"]')
    await page.fill('input[inputmode=numeric]', '5000000')
    const before = log.length
    await page.click('form[aria-label="Ghi doanh thu"] button[type=submit]')
    await page.waitForFunction(() => /Đã lưu/.test(document.body.innerText), null, { timeout: 8000 })
    const row = db.tables.sales_tickets.find(r => r.sale_date === '2026-11-04')
    check('S1A save stores the accounting description', row?.notes === 'Doanh thu bán lẻ tạp hóa ngày 04/11/2026 theo bảng kê ngày 04/11/2026', row?.notes)
    check('S1A save uses one request', log.length - before === 1, String(log.length - before))
    text = await body(page)
    check('S1A saved day shows "Đã ghi … đ"', /Đã ghi\s+5\.000\.000 đ/.test(text))
    check('S1A still no description after save', !/Diễn giải|theo bảng kê/.test(text))
    await page.screenshot({ path: path.join(outDir, 's1a-sau-khi-luu-390.png') })
    // Closed month (09/2026): read-only message kept.
    for (let i = 0; i < 2; i += 1) { await page.click('[aria-label="Tháng trước"]'); await page.waitForTimeout(400) }
    text = await body(page)
    check('S1A closed month warning kept', /đã chốt sổ/i.test(text) && await page.$eval('input[inputmode=numeric]', i => i.disabled))
    await page.screenshot({ path: path.join(outDir, 's1a-thang-da-chot-390.png') })
    check('S1A no console errors', errors.length === 0, errors.join(' | '))
    await context.close()
  }

  // Ledger still prints the description column for each day.
  {
    const { context, page } = await open(browser, base, 's1a?view=ledger&month=2026-11', { width: 1440, height: 900 })
    const text = await body(page)
    check('Ledger keeps per-day description', /Doanh thu bán lẻ tạp hóa ngày 01\/11\/2026 theo bảng kê ngày 01\/11\/2026/.test(text))
    check('Ledger missing-day warning kept', /Còn \d+ ngày chưa ghi/.test(text))
    await context.close()
  }

  // Phone header names the S1A sub-screen.
  for (const [view, title] of [['ledger', 'Sổ S1a-HKD'], ['closeBook', 'Chốt sổ'], ['importHistory', 'Nhập sổ cũ']]) {
    const { context, page } = await open(browser, base, `s1a?view=${view}`)
    const t = await page.textContent('.mobile-topbar-title')
    check(`Phone header for ${view}`, t === title, t)
    await context.close()
  }

  // Close book confirmation still warns about missing days.
  {
    const { context, page } = await open(browser, base, 's1a?view=closeBook')
    await page.click('button:has-text("Chốt sổ tháng 11/2026")')
    await page.waitForTimeout(300)
    const dlg = await page.textContent('[role=dialog]')
    check('Close book dialog keeps missing-day warning', /Còn 6 ngày chưa ghi/.test(dlg) && /mở lại sổ/.test(dlg), dlg)
    await page.screenshot({ path: path.join(outDir, 'chot-so-xac-nhan-390.png') })
    await context.close()
  }

  // Report: period shown once, profit note behind a disclosure.
  {
    const { context, page, log } = await open(browser, base, 'bao-cao')
    let text = await body(page)
    check('Report has no "Đang xem" line', !/Đang xem/.test(text))
    check('Report cards do not repeat the period', !/hóa đơn · Tháng 11\/2026/.test(text))
    check('Report profit note collapsed by default', /Không phải lợi nhuận/.test(text) && !/chưa tính tồn kho/i.test(text))
    await page.click('summary:has-text("Không phải lợi nhuận")')
    text = await body(page)
    check('Report profit note opens', /chưa tính tồn kho/i.test(text))
    const before = log.length
    await page.click('button[aria-label="Tải lại số liệu"]')
    await page.waitForTimeout(800)
    check('Report refresh re-reads (icon button works)', log.length > before, String(log.length - before))
    await page.screenshot({ path: path.join(outDir, 'bao-cao-mo-ghi-chu-390.png'), fullPage: true })
    await context.close()
  }

  // Price lookup: icon refresh, search, edit dialog, VAT source.
  {
    const { context, page, log } = await open(browser, base, 'tra-cuu-gia')
    const before = log.length
    await page.click('button[aria-label="Tải lại số liệu"]')
    await page.waitForTimeout(800)
    check('Price refresh icon reloads', log.length > before)
    await page.fill('input[placeholder="Tìm tên hoặc mã sản phẩm"]', 'loại 104')
    await page.waitForTimeout(300)
    check('Price search works', /Bánh quy loại 104/.test(await body(page)))
    await page.click('button[aria-label^="Sửa Bánh quy loại 104"]')
    await page.waitForTimeout(300)
    check('Price edit dialog opens', /Chỉnh sửa sản phẩm/.test(await body(page)))
    await page.screenshot({ path: path.join(outDir, 'tra-gia-sua-390.png') })
    await context.close()
  }

  // Invoice history: compact card detail, image viewer, delete warning.
  {
    const { context, page } = await open(browser, base, 'nhat-ky-hoa-don')
    await page.locator('button:has-text("Xem chi tiết"):visible').first().click()
    await page.waitForTimeout(600)
    check('Invoice card expands', await page.locator('button:has-text("Thu gọn"):visible').count() === 1)
    await page.locator('button[aria-label="Xem ảnh hóa đơn"]:visible').first().click()
    await page.waitForTimeout(400)
    check('Invoice image viewer opens', await page.locator('[role=dialog], img[alt*="hóa đơn"]').count() > 0)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(300)
    await page.locator('button[aria-label="Xóa hóa đơn"]:visible').first().click()
    await page.waitForTimeout(300)
    const t = await body(page)
    check('Invoice delete still asks for confirmation', /Xóa hóa đơn|không thể hoàn tác|chắc chắn/i.test(t))
    await page.screenshot({ path: path.join(outDir, 'hoa-don-xoa-390.png') })
    await context.close()
  }

  // Invoice entry: sentence-case labels, both save buttons point at the same form.
  {
    const { context, page } = await open(browser, base, 'hoa-don')
    const tt = await page.$eval('.form-group label', l => getComputedStyle(l).textTransform)
    check('Invoice labels not uppercase', tt === 'none', tt)
    check('Invoice page title not repeated on phone', await page.locator('h1:visible').count() === 0)
    await page.click('#tab-retail')
    await page.waitForTimeout(200)
    await page.click('#btn-save')
    await page.waitForTimeout(400)
    check('Invoice validation error still shown', /Vui lòng nhập đầy đủ|bắt buộc/i.test(await body(page)))
    await context.close()
  }

  // Accounts on the phone: cards, no sideways table.
  {
    const { context, page } = await open(browser, base, 'admin/users', { width: 360, height: 640 })
    const ox = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)
    check('Accounts no horizontal overflow at 360', !ox)
    check('Accounts role in Vietnamese', /Chủ hộ/.test(await body(page)) && !/ADMIN|STAFF/.test(await body(page)))
    await page.click('button[aria-label^="Sửa"]')
    await page.waitForTimeout(300)
    check('Accounts edit dialog opens', await page.locator('select').count() > 0)
    await context.close()
  }

  const failed = results.filter(r => !r.ok)
  fs.writeFileSync(path.join(outDir, 'refinement-checks.json'), JSON.stringify(results, null, 1))
  console.error(`${results.length - failed.length}/${results.length} passed`)
  await browser.close(); server.close()
  process.exit(failed.length ? 1 : 0)
}
main().catch(e => { console.error(e); process.exit(1) })
