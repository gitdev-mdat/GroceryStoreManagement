// Usage: node tests/perf/runScenarios.mjs <distDir>
// Correctness scenarios against the mock Supabase (never the real database):
//   B rapid navigation with out-of-order slow responses
//   D save → verify DB row, editor, calendar, month total; edit; no duplicate
//   E two household devices: a save on one appears on the other
//   F network failures: no false success, no fake zero, no double submit
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { installMockSupabase, seedData, sessionFor, PROJECT_REF } from './mockSupabase.mjs'

const { chromium } = createRequire(import.meta.url)('playwright')
const [distDir] = process.argv.slice(2)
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

const fmtDay = (iso) => `${iso.slice(8)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`
const vnd = (n) => Number(n).toLocaleString('vi-VN')

async function open(browser, base, db, opts = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' })
  const log = []
  await installMockSupabase(context, { db: db.tables, userId: db.userId, log, ...opts })
  await context.addInitScript(([key, value, fixed]) => {
    localStorage.setItem(key, value)
    const RealDate = Date
    const offset = new RealDate(fixed).getTime() - RealDate.now()
    class FixedDate extends RealDate { constructor(...a) { super(...(a.length ? a : [RealDate.now() + offset])) } static now() { return RealDate.now() + offset } }
    globalThis.Date = FixedDate
  }, [`sb-${PROJECT_REF}-auth-token`, JSON.stringify(sessionFor(db.userId)), `${TODAY}T09:00:00+07:00`])
  const page = await context.newPage()
  page.on('dialog', d => d.accept())
  await page.goto(`${base}/s1a`)
  return { context, page, log }
}

const amountValue = (page) => page.evaluate(() => { const i = document.querySelector('input[inputmode=numeric]'); return i ? { v: i.value.replace(/\D/g, ''), disabled: i.disabled } : null })
const text = (page) => page.evaluate(() => document.body.innerText)
const waitReady = (page) => page.waitForFunction(() => { const i = document.querySelector('input[inputmode=numeric]'); return i && !i.disabled }, null, { timeout: 15000 })
const save = (page) => page.click('form[aria-label="Ghi doanh thu"] button[type=submit]')

async function main() {
  const { server, port } = await serve(path.resolve(distDir))
  const base = `http://localhost:${port}`
  const browser = await chromium.launch()

  // ── B. Rapid navigation, responses arriving out of order ────────────────
  {
    const db = seedData({ today: TODAY })
    const slow = { '2026-10': 2500, '2026-09': 1200, '2026-08': 300 }
    const latency = (e) => { const m = /sale_date=gte\.(\d{4}-\d{2})/.exec(e.query); return m && slow[m[1]] != null ? slow[m[1]] : 80 }
    const { context, page } = await open(browser, base, db, { latency })
    await waitReady(page)
    await page.waitForTimeout(100) // before the neighbouring months are prefetched
    for (let i = 0; i < 3; i += 1) await page.click('[aria-label="Tháng trước"]')
    for (let i = 0; i < 3; i += 1) await page.click('[aria-label="Tháng sau"]')
    await page.waitForTimeout(3500) // every delayed response has landed
    const header = await page.evaluate(() => [...document.querySelectorAll('h2')].map(h => h.textContent).join('|'))
    const byDate = new Map(db.tables.sales_tickets.map(r => [r.sale_date, r.total_amount]))
    const shown = await amountValue(page)
    const selectedLabel = await page.evaluate(() => document.querySelector('[aria-label="Doanh thu trong tháng"] button[aria-pressed=true]')?.getAttribute('aria-label'))
    check('B1 month header follows last click after late responses', header.includes('Tháng 11/2026'), header)
    check('B1 editor shows the selected day value, not a late month', selectedLabel?.startsWith('28/11/2026') && shown?.v === String(byDate.get('2026-11-28') ?? ''), `${selectedLabel} → ${shown?.v}`)

    // Rapid day clicks 05→09/11 then save: only 09/11 may change.
    for (const d of ['2026-11-05', '2026-11-06', '2026-11-07', '2026-11-08', '2026-11-09']) await page.click(`button[aria-label^="${fmtDay(d)}:"]`)
    const before = new Map(db.tables.sales_tickets.map(r => [r.sale_date, r.total_amount]))
    await page.fill('input[inputmode=numeric]', '7777000')
    await save(page)
    await page.waitForFunction(() => /Đã (lưu|cập nhật)/.test(document.body.innerText), null, { timeout: 8000 })
    const after = new Map(db.tables.sales_tickets.map(r => [r.sale_date, r.total_amount]))
    const changed = [...after].filter(([d, v]) => before.get(d) !== v).map(([d]) => d)
    check('B2 save after rapid clicks writes only the selected day', changed.length === 1 && changed[0] === '2026-11-09', changed.join(','))
    await context.close()
  }

  // ── D. Revenue mutation consistency ─────────────────────────────────────
  {
    const db = seedData({ today: TODAY })
    const { context, page, log } = await open(browser, base, db)
    await waitReady(page)
    const day = '2026-11-22'
    const monthTotal = () => db.tables.sales_tickets.filter(r => r.sale_date.startsWith('2026-11')).reduce((n, r) => n + r.total_amount, 0)
    const total0 = monthTotal()
    const shownTotal = () => page.evaluate(() => document.querySelector('dd')?.textContent || '')
    check('D0 test day has no record', !db.tables.sales_tickets.some(r => r.sale_date === day))
    await page.click(`button[aria-label^="${fmtDay(day)}:"]`)
    await page.fill('input[inputmode=numeric]', '4100000')
    await save(page)
    await page.waitForFunction(() => /Đã lưu/.test(document.body.innerText), null, { timeout: 8000 })
    const rows = db.tables.sales_tickets.filter(r => r.sale_date === day)
    check('D1 database has exactly one row for the day', rows.length === 1 && rows[0].total_amount === 4100000, JSON.stringify(rows.map(r => r.total_amount)))
    check('D2 calendar cell updated', await page.$(`button[aria-label="${fmtDay(day)}: ${vnd(4100000)} đồng"]`) !== null)
    check('D3 month total updated', (await shownTotal()).replace(/\D/g, '') === String(total0 + 4100000), await shownTotal())
    check('D4 editor switched to update mode', /Cập nhật doanh thu/.test(await text(page)))
    await page.fill('input[inputmode=numeric]', '4200000')
    await save(page)
    await page.waitForFunction(() => /Đã cập nhật/.test(document.body.innerText), null, { timeout: 8000 })
    const rows2 = db.tables.sales_tickets.filter(r => r.sale_date === day)
    check('D5 edit updates the same row (no duplicate)', rows2.length === 1 && rows2[0].total_amount === 4200000 && rows2[0].id === rows[0].id)
    check('D6 month total after edit', (await shownTotal()).replace(/\D/g, '') === String(total0 + 4200000), await shownTotal())
    check('D7 no full reload after save', !log.some(e => e.method === 'GET' && e.path.endsWith('/profiles') && e.t > log.find(x => x.method === 'POST').t))
    // Delete the test row (the mock's own data) and confirm totals return.
    await page.click('button:has-text("Xóa")')
    await page.click('button:has-text("Xóa doanh thu")')
    await page.waitForFunction(() => /Đã xóa/.test(document.body.innerText), null, { timeout: 8000 })
    check('D8 cleanup restores the original month total', monthTotal() === total0 && (await shownTotal()).replace(/\D/g, '') === String(total0))
    await context.close()
  }

  // ── E. Two devices ──────────────────────────────────────────────────────
  {
    const db = seedData({ today: TODAY }) // one shared database
    const a = await open(browser, base, db)
    const b = await open(browser, base, db)
    await waitReady(a.page); await waitReady(b.page)
    const day = '2026-11-22'
    await a.page.click(`button[aria-label^="${fmtDay(day)}:"]`)
    await a.page.fill('input[inputmode=numeric]', '5300000')
    await save(a.page)
    await a.page.waitForFunction(() => /Đã lưu/.test(document.body.innerText), null, { timeout: 8000 })
    await b.page.waitForTimeout(10_500) // B was opened > 10 s ago
    await b.page.evaluate(() => window.dispatchEvent(new Event('focus'))) // family member returns to the app
    const seen = await b.page.waitForSelector(`button[aria-label="${fmtDay(day)}: ${vnd(5300000)} đồng"]`, { timeout: 5000 }).then(() => true, () => false)
    check('E1 save on device A appears on device B after returning to the app', seen)
    await a.context.close(); await b.context.close()
  }

  // ── F. Network failures ─────────────────────────────────────────────────
  {
    const db = seedData({ today: TODAY })
    let offline = true
    const { context, page, log } = await open(browser, base, db, { fail: (e) => offline && e.path.endsWith('/sales_tickets') })
    await page.waitForFunction(() => /Thử lại/.test(document.body.innerText), null, { timeout: 15000 })
    const v = await amountValue(page)
    const body = await text(page)
    check('F1 failed month load is not shown as "no revenue"', !/Ngày này chưa có doanh thu/.test(body) && v.disabled, `disabled=${v.disabled}`)
    offline = false
    await page.click('button:has-text("Thử lại")')
    await waitReady(page)
    check('F2 retry loads the month', /\d đ/.test(await page.evaluate(() => document.querySelector('dd')?.textContent || '')) && !(await amountValue(page)).disabled)

    const day = '2026-11-22'
    await page.click(`button[aria-label^="${fmtDay(day)}:"]`)
    await page.fill('input[inputmode=numeric]', '6100000')
    offline = true
    await save(page)
    await page.waitForFunction(() => document.querySelector('[role=alert]'), null, { timeout: 8000 })
    const afterFail = await text(page)
    check('F3 failed save shows an error, no success', !/Đã lưu/.test(afterFail) && /chưa được lưu|Không lưu/i.test(afterFail))
    check('F4 typed amount is kept after failure', (await amountValue(page)).v === '6100000')
    check('F5 nothing written', !db.tables.sales_tickets.some(r => r.sale_date === day))
    offline = false
    const posts0 = log.filter(e => e.method === 'POST').length
    await page.evaluate(() => { const b = document.querySelector('form[aria-label="Ghi doanh thu"] button[type=submit]'); b.click(); b.click(); document.querySelector('form[aria-label="Ghi doanh thu"]').requestSubmit() })
    await page.waitForFunction(() => /Đã lưu/.test(document.body.innerText), null, { timeout: 8000 })
    await page.waitForTimeout(800)
    check('F6 triple submit sends one request', log.filter(e => e.method === 'POST').length - posts0 === 1, String(log.filter(e => e.method === 'POST').length - posts0))
    check('F7 exactly one row after retry', db.tables.sales_tickets.filter(r => r.sale_date === day).length === 1)
    await context.close()
  }

  await browser.close(); server.close()
  console.log(JSON.stringify(results, null, 1))
  process.exit(results.every(r => r.ok) ? 0 : 1)
}

main().catch(err => { console.error(err); process.exit(2) })
