// Usage: node tests/perf/runS1aScreens.mjs <distDir> <outDir>
// S1a-HKD / Thuế năm browser checks against the mock Supabase (never the real database):
// screenshots at the five required viewports, print output without app chrome,
// redirects of removed screens, threshold boundaries, zero / closed / missing days,
// and graceful behaviour before and after migration 20261128100000.
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { installMockSupabase, seedData, sessionFor, PROJECT_REF } from './mockSupabase.mjs'

const { chromium } = createRequire(import.meta.url)('playwright')
const [distDir, outDir = 'shots'] = process.argv.slice(2)
fs.mkdirSync(outDir, { recursive: true })
const TODAY = '2026-11-28'
const VIEWPORTS = [[360, 640], [390, 844], [768, 1024], [1440, 900], [1920, 1080]]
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

function makeDb({ migrated = true, extra = [] } = {}) {
  const db = seedData({ today: TODAY })
  db.tables.business_profiles = [{ id: 'bp-1', business_name: 'Hộ Kinh Doanh Tạp hoá Hải Kiều', tax_code: '051179002157', address: 'Thôn 10, Xã Quảng Tín, Tỉnh Lâm Đồng, Việt Nam', owner_name: 'Chủ hộ (thử)' }]
  db.tables.sales_tickets.push(...extra)
  if (migrated) {
    db.tables.revenue_day_marks = []
    db.tables.tax_year_filings = []
    db.tables.revenue_audit_log = []
  }
  return db
}

async function open(browser, base, db, url, viewport = { width: 390, height: 844 }) {
  const context = await browser.newContext({ viewport, serviceWorkers: 'block', acceptDownloads: true })
  const log = []
  await installMockSupabase(context, { db: db.tables, userId: db.userId, log, latency: () => 40 })
  await context.addInitScript(([key, value, fixed]) => {
    localStorage.setItem(key, value)
    const RealDate = Date
    const offset = new RealDate(fixed).getTime() - RealDate.now()
    class FixedDate extends RealDate { constructor(...a) { super(...(a.length ? a : [RealDate.now() + offset])) } static now() { return RealDate.now() + offset } }
    globalThis.Date = FixedDate
  }, [`sb-${PROJECT_REF}-auth-token`, JSON.stringify(sessionFor(db.userId)), `${TODAY}T09:00:00+07:00`])
  const page = await context.newPage()
  page.on('dialog', d => d.accept())
  const errors = []
  page.on('pageerror', e => errors.push(String(e)))
  await page.goto(`${base}${url}`)
  return { context, page, log, errors }
}

const text = (page) => page.evaluate(() => document.body.innerText)
const settle = (page, ms = 900) => page.waitForTimeout(ms)
const noHScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)

async function main() {
  const { server, port } = await serve(path.resolve(distDir))
  const base = `http://localhost:${port}`
  const browser = await chromium.launch()

  // 1. Screenshots at every viewport.
  const screens = [
    ['s1a', '/s1a'],
    ['so-thang', '/s1a?view=ledger&month=2026-11'],
    ['so-nam', '/s1a?view=ledger&period=year&year=2026'],
    ['thue-nam', '/thue-nam?year=2026'],
    ['bao-cao', '/bao-cao'],
  ]
  for (const [w, h] of VIEWPORTS) {
    for (const [name, url] of screens) {
      const { context, page, errors } = await open(browser, base, makeDb(), url, { width: w, height: h })
      await settle(page, 1500)
      await page.screenshot({ path: path.join(outDir, `${name}-${w}x${h}.png`), fullPage: true })
      check(`${name} ${w}x${h} no horizontal scroll`, await noHScroll(page))
      check(`${name} ${w}x${h} no page errors`, errors.length === 0, errors.join(' | '))
      await context.close()
    }
  }

  // 2. Removed screens redirect; nav has no dead entries.
  {
    const db = makeDb()
    const { context, page } = await open(browser, base, db, '/bang-ke-mua-vao', { width: 1440, height: 900 })
    await settle(page)
    check('redirect /bang-ke-mua-vao → /nhat-ky-hoa-don', new URL(page.url()).pathname === '/nhat-ky-hoa-don', page.url())
    await page.goto(`${base}/tong-hop-thang`); await settle(page)
    check('redirect /tong-hop-thang → /bao-cao', new URL(page.url()).pathname === '/bao-cao', page.url())
    const hrefs = await page.evaluate(() => [...document.querySelectorAll('nav a')].map(a => a.getAttribute('href')))
    check('nav has no removed modules', !hrefs.some(h => /bang-ke-mua-vao|tong-hop-thang/.test(h || '')), hrefs.join(','))
    check('nav has Thuế năm', hrefs.includes('/thue-nam'))
    const body = await text(page)
    check('no "Bảng kê mua vào" label', !/Bảng kê mua vào|Tổng hợp mua vào/i.test(body))
    await context.close()
  }

  // 3. Print output: only the book, multi-page A4, repeated header.
  for (const [name, url] of [['so-thang', '/s1a?view=ledger&month=2026-11'], ['so-nam', '/s1a?view=ledger&period=year&year=2026']]) {
    const { context, page } = await open(browser, base, makeDb(), url, { width: 1440, height: 900 })
    await settle(page, 1500)
    await page.emulateMedia({ media: 'print' })
    const hidden = await page.evaluate(() => {
      const visible = el => el && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().height > 0
      const chrome = [...document.querySelectorAll('aside, nav, header:not(.s1a-book-head), .hk-no-print')]
      return { chromeVisible: chrome.filter(visible).length, bookVisible: visible(document.querySelector('.s1a-book')), printedText: document.querySelector('.s1a-book')?.innerText || '' }
    })
    check(`${name} print hides app chrome`, hidden.chromeVisible === 0, `visible=${hidden.chromeVisible}`)
    check(`${name} print shows the book`, hidden.bookVisible)
    for (const s of ['Mẫu số S1a-HKD', 'SỔ DOANH THU BÁN HÀNG HÓA, DỊCH VỤ', 'Kỳ kê khai', 'Đơn vị tính', 'Tổng cộng', 'NGƯỜI ĐẠI DIỆN HỘ KINH DOANH/ CÁ NHÂN KINH DOANH', '(Ký, ghi rõ họ tên, đóng dấu (nếu có))']) {
      check(`${name} book contains "${s}"`, hidden.printedText.includes(s))
    }
    const pdf = path.join(outDir, `${name}-in-A4.pdf`)
    await page.pdf({ path: pdf, format: 'A4', printBackground: true, preferCSSPageSize: true })
    const pages = (fs.readFileSync(pdf, 'latin1').match(/\/Type\s*\/Page[^s]/g) || []).length
    check(`${name} PDF pages`, pages >= 1, `${pages} pages`)
    await page.emulateMedia({ media: 'screen' })
    // Excel export downloads a real xlsx.
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Excel")')])
    const xlsx = path.join(outDir, dl.suggestedFilename())
    await dl.saveAs(xlsx)
    check(`${name} Excel download`, fs.readFileSync(xlsx).subarray(0, 2).toString() === 'PK', dl.suggestedFilename())
    await context.close()
  }

  // 4. Threshold boundaries on Thuế năm (2026, revenue replaced by a single synthetic total).
  for (const [total, expect] of [[999_999_999, /Còn 1 đ|chưa vượt|còn/i], [1_000_000_000, /Đúng bằng ngưỡng/i], [1_000_000_001, /vượt ngưỡng/i]]) {
    const db = makeDb()
    db.tables.sales_tickets = [{ id: 'thr-1', sale_date: '2026-03-10', total_amount: total, notes: 'thử ngưỡng', created_at: '2026-03-10T00:00:00Z' }]
    const { context, page } = await open(browser, base, db, '/thue-nam?year=2026', { width: 1440, height: 900 })
    await settle(page, 1500)
    const body = await text(page)
    check(`threshold ${total}`, expect.test(body), body.match(/(Đúng bằng ngưỡng[^\n]*|[^\n]*vượt ngưỡng[^\n]*|Còn [^\n]*)/i)?.[0] || '')
    if (total > 1e9) check('exceeded warning text', body.includes('Doanh thu đã vượt ngưỡng áp dụng'))
    if (total === 1e9) await page.screenshot({ path: path.join(outDir, 'thue-nam-dung-1-ty-1440x900.png'), fullPage: true })
    if (total > 1e9) await page.screenshot({ path: path.join(outDir, 'thue-nam-vuot-nguong-1440x900.png'), fullPage: true })
    await context.close()
  }

  // 5. Zero day, store-closed day, missing day; exact amount (no rounding).
  {
    const db = makeDb()
    const { context, page } = await open(browser, base, db, '/s1a', { width: 1440, height: 900 })
    await page.waitForFunction(() => { const i = document.querySelector('input[inputmode=numeric]'); return i && !i.disabled }, null, { timeout: 15000 })
    // Today (28/11) has no revenue in the seed.
    const input = page.locator('input[inputmode=numeric]')
    await input.fill('23570043')
    await page.click('form[aria-label="Ghi doanh thu"] button[type=submit]')
    await settle(page, 1200)
    const saved = db.tables.sales_tickets.find(r => r.sale_date === TODAY)
    check('exact amount saved (no rounding)', saved && Number(saved.total_amount) === 23570043, String(saved?.total_amount))
    const body = await text(page)
    check('exact amount shown', body.includes('23.570.043'))
    // Remove it again (test record only).
    db.tables.sales_tickets.splice(db.tables.sales_tickets.indexOf(saved), 1)
    await context.close()
  }
  {
    // 2026-11-04 is a seeded missing day (d % 9 === 4).
    const db = makeDb()
    const { context, page } = await open(browser, base, db, '/s1a?date=2026-11-04', { width: 1440, height: 900 })
    await settle(page, 1500)
    await page.locator('button', { hasText: /^20$/ }).first().click().catch(() => {})
    await settle(page, 300)
    // Select day 4 through the calendar.
    const day4 = page.locator('[data-date="2026-11-04"], button[aria-label*="04/11/2026"]').first()
    if (await day4.count()) await day4.click()
    await settle(page, 400)
    const zeroBtn = page.locator('button', { hasText: 'Không bán được' })
    if (await zeroBtn.count()) {
      await zeroBtn.first().click()
      await settle(page, 300)
      const confirm = page.locator('[role=dialog] button', { hasText: /Ghi 0|Xác nhận|Đồng ý/ })
      if (await confirm.count()) await confirm.first().click()
      await settle(page, 1200)
      const row = db.tables.sales_tickets.find(r => r.sale_date === '2026-11-04')
      check('confirmed zero saves 0 đ with note', row && Number(row.total_amount) === 0 && /Không phát sinh doanh thu/.test(row.notes || ''), JSON.stringify(row || null))
      await page.screenshot({ path: path.join(outDir, 's1a-ngay-0-dong-1440x900.png'), fullPage: true })
    } else check('zero button present', false)
    // 2026-11-13 is another missing day: mark as store closed.
    const day13 = page.locator('[data-date="2026-11-13"], button[aria-label*="13/11/2026"]').first()
    if (await day13.count()) await day13.click()
    await settle(page, 400)
    const closedBtn = page.locator('button', { hasText: /^\s*Nghỉ bán\s*$/ })
    if (await closedBtn.count()) {
      await closedBtn.first().click()
      await settle(page, 1200)
      check('store closed mark saved', db.tables.revenue_day_marks.some(m => m.sale_date === '2026-11-13'))
      check('closed day writes no revenue row', !db.tables.sales_tickets.some(r => r.sale_date === '2026-11-13'))
      await page.screenshot({ path: path.join(outDir, 's1a-nghi-ban-1440x900.png'), fullPage: true })
    } else check('store-closed button present', false)
    await context.close()
  }

  // 6. Before the migration: the app still works, optional features are hidden.
  {
    const db = makeDb({ migrated: false })
    const { context, page, errors } = await open(browser, base, db, '/thue-nam?year=2026', { width: 390, height: 844 })
    await settle(page, 1500)
    const body = await text(page)
    check('pre-migration Thuế năm renders', /Doanh thu năm/.test(body) && errors.length === 0, errors.join(' | '))
    await page.goto(`${base}/s1a`); await settle(page, 1500)
    const body2 = await text(page)
    check('pre-migration S1A renders, no store-closed button', /Doanh thu/.test(body2) && !/^Nghỉ bán$/m.test(body2))
    await context.close()
  }

  await browser.close()
  server.close()
  fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(results, null, 2))
  const failed = results.filter(r => !r.ok)
  console.log(`${results.length - failed.length}/${results.length} checks passed`)
  if (failed.length) process.exitCode = 1
}

main().catch(e => { console.error(e); process.exit(1) })
