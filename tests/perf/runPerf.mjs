// Usage: node tests/perf/runPerf.mjs <distDir> <label> [runs]
// Serves a production build, answers Supabase with the mock (measured VN
// latency), and times the daily workflows on a 390×844 phone viewport with
// 4× CPU throttling. Prints JSON to stdout.
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { installMockSupabase, seedData, sessionFor, PROJECT_REF } from './mockSupabase.mjs'

// Playwright is resolved like CommonJS so a globally installed copy works (NODE_PATH).
const { chromium } = createRequire(import.meta.url)('playwright')

const [distDir, label = 'run', runsArg = '5'] = process.argv.slice(2)
const RUNS = Number(runsArg)
const TODAY = '2026-11-28'

function serve(dir) {
  const types = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml' }
  const server = http.createServer((req, res) => {
    let file = path.join(dir, decodeURIComponent(new URL(req.url, 'http://x').pathname))
    if (!file.startsWith(dir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dir, 'index.html')
    res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' })
    fs.createReadStream(file).pipe(res)
  })
  return new Promise(resolve => server.listen(0, () => resolve({ server, port: server.address().port })))
}

const stats = (xs) => {
  const s = [...xs].sort((a, b) => a - b)
  const q = (p) => s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)]
  return { n: s.length, median: Math.round(q(0.5)), p95: Math.round(q(0.95)), min: Math.round(s[0]), max: Math.round(s[s.length - 1]) }
}

function dupCount(entries) {
  const seen = new Map()
  for (const e of entries) { const k = `${e.method} ${e.path}${e.query}`; seen.set(k, (seen.get(k) || 0) + 1) }
  return [...seen.values()].reduce((n, c) => n + (c - 1), 0)
}

// Runs `action` in the page and polls `cond` every animation frame; returns ms.
async function timed(page, action, cond, timeout = 15000) {
  return page.evaluate(async ([a, c, limit]) => {
    const act = new Function(a); const ok = new Function(c)
    const t0 = performance.now()
    act()
    while (!ok()) {
      if (performance.now() - t0 > limit) return -1
      await new Promise(r => requestAnimationFrame(r))
    }
    return performance.now() - t0
  }, [action, cond, timeout])
}

const fmtDay = (iso) => `${iso.slice(8)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`
const amountIs = (amount) => `const i=document.querySelector('input[inputmode=numeric]'); return !!i && !i.disabled && i.value.replace(/\\D/g,'')===${JSON.stringify(String(amount ?? ''))}`
const clickSel = (sel) => `document.querySelector(${JSON.stringify(sel)}).click()`
const navTo = (to) => `history.pushState({}, '', ${JSON.stringify(to)}); dispatchEvent(new PopStateEvent('popstate'))`
const s1aReady = `const i=document.querySelector('input[inputmode=numeric]'); const t=[...document.querySelectorAll('dd')].map(d=>d.textContent).join('|'); return !!i && !i.disabled && /\\d đ/.test(t)`
const monthShown = (ym) => `const h=[...document.querySelectorAll('h2')].some(h=>h.textContent.includes('Tháng ${ym.slice(5)}/${ym.slice(0, 4)}')); const t=[...document.querySelectorAll('dd')].map(d=>d.textContent).join('|'); return h && /\\d đ/.test(t) && !document.querySelector('[aria-label="Doanh thu trong tháng"] .opacity-50')`

async function newPage(browser, base, { latency, fail } = {}) {
  const { userId, tables } = seedData({ today: TODAY })
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' })
  const log = []
  await installMockSupabase(context, { db: tables, userId, log, latency, fail })
  const session = sessionFor(userId)
  await context.addInitScript(([key, value, fixed]) => {
    localStorage.setItem(key, value)
    // Freeze "today" so both builds see the same month.
    const RealDate = Date
    const offset = new RealDate(fixed).getTime() - RealDate.now()
    class FixedDate extends RealDate { constructor(...a) { super(...(a.length ? a : [RealDate.now() + offset])) } static now() { return RealDate.now() + offset } }
    globalThis.Date = FixedDate
  }, [`sb-${PROJECT_REF}-auth-token`, JSON.stringify(session), `${TODAY}T09:00:00+07:00`])
  const page = await context.newPage()
  const cdp = await context.newCDPSession(page)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  const errors = []
  page.on('pageerror', e => errors.push(String(e)))
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
  return { context, page, log, tables, errors, base }
}

async function main() {
  const { server, port } = await serve(path.resolve(distDir))
  const base = `http://localhost:${port}`
  const browser = await chromium.launch()
  const out = { label, runs: RUNS, scenarios: {} }
  const add = (name, ms, reqs, extra = {}) => {
    const s = (out.scenarios[name] ||= { ms: [], requests: [], duplicates: [], bytes: [], ...extra })
    s.ms.push(ms); if (reqs) { s.requests.push(reqs.length); s.duplicates.push(dupCount(reqs)); s.bytes.push(reqs.reduce((n, e) => n + e.bytes, 0)) }
  }

  for (let run = 0; run < RUNS; run += 1) {
    const ctx = await newPage(browser, base)
    const { page, log, tables } = ctx
    const byDate = () => new Map(tables.sales_tickets.map(r => [r.sale_date, r.total_amount]))

    // 1. Initial authenticated load straight into S1A.
    await page.goto(`${base}/s1a`)
    await page.waitForFunction(new Function(s1aReady), null, { polling: 'raf', timeout: 20000 })
    const ready = await page.evaluate(() => performance.now())
    await page.waitForTimeout(1500)
    add('initialLoad', ready, log.slice())
    const jsBytes = await page.evaluate(() => performance.getEntriesByType('resource').filter(e => e.name.endsWith('.js')).reduce((n, e) => n + e.encodedBodySize, 0))
    add('initialJsBytes', jsBytes)

    // 2. Previous day (same month).
    let mark = log.length
    add('dateSwitch', await timed(page, clickSel('[aria-label="Ngày trước"]'), amountIs(byDate().get('2026-11-27'))), log.slice(mark))

    // 3. Ten same-month calendar selections.
    mark = log.length
    const days = ['2026-11-02', '2026-11-03', '2026-11-05', '2026-11-08', '2026-11-10', '2026-11-12', '2026-11-13', '2026-11-16', '2026-11-20', '2026-11-24']
    let ten = 0
    for (const d of days) {
      const ms = await timed(page, clickSel(`button[aria-label^="${fmtDay(d)}:"]`), amountIs(byDate().get(d) ?? ''))
      add('calendarDateSelect', ms)
      ten += ms
    }
    add('tenSameMonthSelections', ten, log.slice(mark))

    // 4. Month switching: previous month, then back to current.
    mark = log.length
    add('monthPrev', await timed(page, clickSel('[aria-label="Tháng trước"]'), monthShown('2026-10')), log.slice(mark))
    add('editorUsableAfterMonthNav', await page.evaluate(() => { const i = document.querySelector('input[inputmode=numeric]'); return i && !i.disabled ? 1 : 0 }))
    await page.waitForTimeout(800)
    mark = log.length
    add('monthBack', await timed(page, clickSel('[aria-label="Tháng sau"]'), monthShown('2026-11')), log.slice(mark))
    await page.waitForTimeout(800)

    // 5. Crossing a month boundary with the day arrows (01/11 → 31/10).
    await timed(page, clickSel(`button[aria-label^="${fmtDay('2026-11-01')}:"]`), amountIs(byDate().get('2026-11-01') ?? ''))
    mark = log.length
    add('crossMonthDay', await timed(page, clickSel('[aria-label="Ngày trước"]'), amountIs(byDate().get('2026-10-31') ?? '')), log.slice(mark))
    await page.waitForTimeout(800)

    // 6. Save revenue on a missing day of the current month, then edit it.
    // Returning user: same device opens the app again (session already stored).
    mark = log.length
    await page.goto(`${base}/s1a`)
    await page.waitForFunction(new Function(s1aReady), null, { polling: 'raf', timeout: 20000 })
    add('reopenApp', await page.evaluate(() => performance.now()), log.slice(mark))
    await page.waitForTimeout(1200)
    const missing = '2026-11-22'
    await timed(page, clickSel(`button[aria-label^="${fmtDay(missing)}:"]`), amountIs(''))
    await page.fill('input[inputmode=numeric]', '3456000')
    mark = log.length
    const saveDone = `return [...document.querySelectorAll('[role=status]')].some(e=>/Đã lưu/.test(e.textContent)) && !!document.querySelector('button[aria-label^="${fmtDay(missing)}: 3.456.000"]')`
    add('saveRevenue', await timed(page, `document.querySelector('form[aria-label="Ghi doanh thu"] button[type=submit]').click()`, saveDone), log.slice(mark))
    await page.waitForTimeout(600)
    await page.fill('input[inputmode=numeric]', '3500000')
    mark = log.length
    const editDone = `return [...document.querySelectorAll('[role=status]')].some(e=>/Đã cập nhật/.test(e.textContent)) && !!document.querySelector('button[aria-label^="${fmtDay(missing)}: 3.500.000"]')`
    add('editRevenue', await timed(page, `document.querySelector('form[aria-label="Ghi doanh thu"] button[type=submit]').click()`, editDone), log.slice(mark))
    out.duplicateRowsAfterSave = tables.sales_tickets.filter(r => r.sale_date === missing).length
    await page.waitForTimeout(600)

    // 7. Price lookup: open, search, leave, come back.
    const priceReady = `return /\\d+ sản phẩm/.test(document.body.innerText) && !/Đang tải/.test(document.body.innerText)`
    mark = log.length
    add('priceOpen', await timed(page, navTo('/tra-cuu-gia'), priceReady), log.slice(mark))
    await page.waitForTimeout(500)
    const search = await page.evaluate(async () => {
      const input = document.querySelector('input[placeholder^="Tìm theo mã SKU"], input[placeholder^="Tìm tên hoặc mã"]')
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
      const t0 = performance.now()
      for (const text of ['d', 'da', 'dau', 'dau ', 'dau a', 'dau an', 'dau an 1']) {
        setter.call(input, text); input.dispatchEvent(new Event('input', { bubbles: true }))
        await new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)))
      }
      while (!/\d+ sản phẩm/.test(document.body.innerText)) await new Promise(r => requestAnimationFrame(r))
      return (performance.now() - t0) / 7
    })
    add('priceSearchKeystroke', search)
    await timed(page, navTo('/s1a'), s1aReady)
    await page.waitForTimeout(500)
    mark = log.length
    add('priceReopen', await timed(page, navTo('/tra-cuu-gia'), priceReady), log.slice(mark))
    await page.waitForTimeout(500)

    // 8. Financial report.
    // Old page (cards as <article>) or the redesigned page (KPI buttons + SVG chart).
    const reportReady = `return !document.querySelector('.animate-spin') && ((!!document.querySelector('[aria-label="Chọn loại kỳ báo cáo"]') && !document.querySelector('[aria-label="Đang tải dữ liệu báo cáo"]') && document.querySelectorAll('article').length >= 2) || (!!document.querySelector('[aria-label="Xem theo"]') && !document.querySelector('[aria-label="Đang tải số liệu"]') && !!document.querySelector('section svg rect')))`
    mark = log.length
    add('reportOpen', await timed(page, navTo('/bao-cao'), reportReady), log.slice(mark))
    await page.waitForTimeout(500)

    // 9. Invoice history.
    const invoiceReady = `return !!document.querySelector('input[placeholder^="Tìm theo tên công ty"]') && !document.querySelector('.animate-pulse') && /\\d{2}\\/\\d{2}\\/2026/.test(document.body.innerText)`
    mark = log.length
    add('invoiceHistoryOpen', await timed(page, navTo('/nhat-ky-hoa-don'), invoiceReady), log.slice(mark))
    await page.waitForTimeout(500)
    await timed(page, navTo('/s1a'), s1aReady)
    await page.waitForTimeout(500)
    mark = log.length
    add('reportReopen', await timed(page, navTo('/bao-cao'), reportReady), log.slice(mark))
    await page.waitForTimeout(800)

    out.errors = [...new Set([...(out.errors || []), ...ctx.errors])].slice(0, 20)
    if (run === 0) out.sampleLog = log.map(e => `${e.t}ms ${e.method} ${e.path}${e.query.slice(0, 90)} ${e.status} ${e.bytes}B`)
    await ctx.context.close()
  }

  for (const s of Object.values(out.scenarios)) {
    s.summary = stats(s.ms.filter(x => x >= 0))
    s.timeouts = s.ms.filter(x => x < 0).length
    if (s.requests.length) { s.requestsMedian = stats(s.requests).median; s.duplicatesMedian = stats(s.duplicates).median; s.bytesMedian = stats(s.bytes).median }
    delete s.ms; delete s.requests; delete s.duplicates; delete s.bytes
  }
  await browser.close(); server.close()
  console.log(JSON.stringify(out, null, 1))
}

main().catch(err => { console.error(err); process.exit(1) })
