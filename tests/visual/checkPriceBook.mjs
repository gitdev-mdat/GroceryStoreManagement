// Usage: node tests/visual/checkPriceBook.mjs <distDir> <outDir> <db.json> [--before]
// Browser check of the price book (Tra cứu giá): one card per verified
// product, latest purchase price, minimum selling price, price history.
//
// <db.json> is a read-only snapshot of the catalogue tables
// ({ products, price_history, invoices, suppliers }); it is not part of the
// repository. Every Supabase request is answered by the in-browser mock and
// every other host is blocked, so a run never reads or writes the household
// database. display_name is filled from the reviewed manifest, as it will be
// once the display-name migration and script have run.
// --before only captures screenshots (for builds that predate this feature).
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { installMockSupabase, sessionFor, PROJECT_REF, SUPABASE_URL, MEASURED_RTT_MS, COLD_RTT_MS } from '../perf/mockSupabase.mjs'
import { mapPriceBook } from '../../src/lib/priceBook.js'

const { chromium } = createRequire(import.meta.url)('playwright')
const [distDir, outDir, dbFile, ...flags] = process.argv.slice(2)
const BEFORE = flags.includes('--before')
const TODAY = '2026-11-29'
const VIEWPORTS = [[360, 640], [375, 667], [390, 844], [430, 932], [768, 1024], [1440, 900], [1920, 1080]]
const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok: Boolean(ok), detail }); console.error(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`) }

const snapshot = JSON.parse(fs.readFileSync(dbFile, 'utf8'))
const manifest = JSON.parse(fs.readFileSync(new URL('../../artifacts/product-display-name-normalization/product-display-name-manifest.json', import.meta.url), 'utf8'))
// Exactly what the reviewed release writes: READY + HIGH rows only
// (scripts/build-display-name-release-sql.mjs); every other product keeps NULL.
const displayNameOf = new Map(manifest.rows.map(row => [row.product_id, row.status === 'READY' && row.confidence === 'HIGH' ? row.proposed_display_name : null]))

function seed() {
  const userId = 'c0ffee00-0000-4000-8000-000000000001'
  const clone = value => JSON.parse(JSON.stringify(value))
  const products = clone(snapshot.products).map(p => ({ ...p, display_name: displayNameOf.get(p.id) ?? null }))
  const profiles = [{ id: userId, email: 'e2e@example.test', full_name: 'E2E Admin', role: 'ADMIN', is_active: true, created_at: '2026-06-26T00:00:00Z' }]
  return { userId, tables: { profiles, products, price_history: clone(snapshot.price_history), invoices: clone(snapshot.invoices), suppliers: clone(snapshot.suppliers), sales_tickets: [], closed_periods: [], business_profiles: [] } }
}

function serve(dir) {
  const server = http.createServer((req, res) => {
    let file = path.join(dir, decodeURIComponent(new URL(req.url, 'http://x').pathname))
    if (!file.startsWith(dir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dir, 'index.html')
    const type = { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json' }[path.extname(file)] || 'text/html'
    res.writeHead(200, { 'content-type': type })
    fs.createReadStream(file).pipe(res)
  })
  return new Promise(resolve => server.listen(0, () => resolve({ server, port: server.address().port })))
}

async function open(browser, base, { viewport = [390, 844], url = '/tra-cuu-gia', latency = () => 15, scale = 1 } = {}) {
  const db = seed()
  const [w, h] = viewport
  const context = await browser.newContext({ viewport: { width: w, height: h }, serviceWorkers: 'block', deviceScaleFactor: scale, isMobile: w < 768, hasTouch: w < 768 })
  await context.route(u => !u.href.startsWith(base) && !u.href.startsWith(SUPABASE_URL), route => route.abort('blockedbyclient'))
  const log = []
  await installMockSupabase(context, { db: db.tables, userId: db.userId, log, latency })
  const writes = []
  await context.route(`${SUPABASE_URL}/rest/v1/**`, async route => {
    const req = route.request()
    const u = new URL(req.url())
    // The pre-feature build still calls the VAT summary RPC; answer it like production would.
    if (u.pathname.endsWith('/rpc/get_product_vat_source_summaries')) return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: '[]' })
    if (['PATCH', 'POST', 'DELETE'].includes(req.method())) writes.push({ method: req.method(), path: u.pathname, query: decodeURIComponent(u.search), body: req.postData() })
    return route.fallback()
  })
  await context.addInitScript(([key, value, fixed]) => {
    localStorage.setItem(key, value)
    const RealDate = Date
    const offset = new RealDate(fixed).getTime() - RealDate.now()
    class FixedDate extends RealDate { constructor(...a) { super(...(a.length ? a : [RealDate.now() + offset])) } static now() { return RealDate.now() + offset } }
    globalThis.Date = FixedDate
  }, [`sb-${PROJECT_REF}-auth-token`, JSON.stringify(sessionFor(db.userId)), `${TODAY}T09:00:00+07:00`])
  const page = await context.newPage()
  const errors = []
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
  page.on('pageerror', e => errors.push(String(e)))
  page.on('dialog', d => d.dismiss())
  await page.goto(`${base}${url}`)
  return { context, page, db, log, writes, errors }
}

const isMobile = w => w < 768
const cardsSel = w => isMobile(w) ? 'div.block.md\\:hidden > div.bg-white' : 'table tbody tr'
const ready = (page, w) => page.waitForFunction(sel => document.querySelectorAll(sel).length > 0 && !document.body.innerText.includes('Đang tải...'), cardsSel(w), { timeout: 30000 })
const search = async (page, q) => { await page.fill('input[placeholder="Tìm tên hoặc mã sản phẩm"]', q); await page.waitForTimeout(150) }
const tap = (page, selector) => page.locator(selector).locator('visible=true').first().click()
const bodyText = page => page.evaluate(() => document.body.innerText)
const cardTexts = (page, w) => page.evaluate(sel => [...document.querySelectorAll(sel)].map(el => el.innerText), cardsSel(w))
const noHScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
// The card (mobile) or row (desktop) whose text contains `text`.
const cardWith = (page, w, text) => page.locator(cardsSel(w)).filter({ hasText: text }).first()
const vnd = n => `${Number(n).toLocaleString('vi-VN')} ₫`

// Expected values, computed from the same snapshot with the library itself.
const expected = mapPriceBook(seed().tables.products, seed().tables.price_history.map(h => ({ ...h, invoices: snapshot.invoices.find(i => i.id === h.invoice_id) || null })))
const cardOf = id => expected.find(item => item.product_ids.includes(id))
const PEACH_PAIR = '54ba06b7-f0fd-4c3f-905c-793ce8614879'
const PEACH_SMALL = '35de22eb-a7df-42af-9de0-8d21e390e26c'
const byName = name => snapshot.products.find(p => p.product_name === name)

async function main() {
  fs.mkdirSync(outDir, { recursive: true })
  const { server, port } = await serve(path.resolve(distDir))
  const base = `http://localhost:${port}`
  const browser = await chromium.launch()
  const shot = (page, name, opts = {}) => page.screenshot({ path: path.join(outDir, `${name}.png`), ...opts })
  const bblId = snapshot.products.find(p => p.product_name === 'KINH đô bánh bông LAN BO NHO 38GR X 120G')?.id

  for (const [w, h] of VIEWPORTS) {
    const tag = `${w}x${h}`
    const { context, page, errors, log } = await open(browser, base, { viewport: [w, h], scale: 2 })
    await ready(page, w)
    await page.waitForTimeout(300)
    await shot(page, `01-danh-muc-${tag}`)
    await search(page, 'keo ngam mentos vi dao')
    await shot(page, `02-mentos-dao-${tag}`)
    await search(page, 'banh bong lan kinh do bo nho')
    await shot(page, `03-banh-bong-lan-${tag}`)
    await search(page, 'dau cook')
    await shot(page, `04-dau-cook-${tag}`)
    if (BEFORE) { await context.close(); continue }

    // Counts and the Mentos example.
    await search(page, '')
    const activeCards = expected.length
    check(`${tag} one card per verified product`, (await bodyText(page)).includes(`${activeCards} sản phẩm`), `${activeCards} cards for ${snapshot.products.filter(p => p.status === 'ACTIVE').length} records`)
    check(`${tag} no "gợi ý" price anywhere`, !/gợi ý/i.test(await bodyText(page)))
    check(`${tag} no tax-rate or rounding selector`, await page.evaluate(() => document.querySelectorAll('select, input[type=radio], input[type=range]').length === 0))
    check(`${tag} the 1.5% rule is not repeated on cards`, !/1,5%|98,5%/.test(await bodyText(page)))
    check(`${tag} no horizontal page scroll`, await noHScroll(page))
    check(`${tag} status tabs stay on one line`, await page.evaluate(() => [...document.querySelectorAll('[role=tab]')].every(tab => tab.getBoundingClientRect().height <= 40 && tab.scrollWidth <= tab.clientWidth)))
    const firstNames = await page.evaluate(sel => [...document.querySelectorAll(sel)].slice(0, 10).map(el => el.querySelector('.font-bold, .font-semibold')?.textContent?.trim()), cardsSel(w))
    check(`${tag} cards show normalized names, not supplier text`, firstNames.every(name => name && name !== name.toUpperCase()), firstNames.slice(0, 3).join(' | '))
    await search(page, '7days croissant')
    const croissants = await cardTexts(page, w)
    check(`${tag} 7Days croissants show clean Vietnamese names`, croissants.some(t => t.includes('Bánh sừng bò 7Days nhân mứt táo quế 55g')) && croissants.some(t => t.includes('Bánh sừng bò 7Days nhân kem socola 55g')))
    check(`${tag} supplier name is shown only because the search matched it`, croissants.every(t => !/7DAYS CROISSANT/.test(t) || t.includes('Tên gốc:')))
    await shot(page, `10-7days-${tag}`)
    await search(page, 'banh sung bo 7days')
    check(`${tag} display-name search does not repeat the supplier name`, (await cardTexts(page, w)).every(t => !t.includes('Tên gốc:')))
    await search(page, '')

    await search(page, 'keo ngam mentos vi dao')
    const peach = await cardTexts(page, w)
    const pair = cardOf(PEACH_PAIR)
    const small = cardOf(PEACH_SMALL)
    check(`${tag} Mentos peach: 3 records -> 2 cards (verified pair + different pack)`, peach.length === 2, peach.map(t => t.split('\n')[0]).join(' | '))
    check(`${tag} Mentos pair shows latest ${vnd(pair.purchase_price)} and minimum ${vnd(pair.minimum_selling_price)}`, peach.some(t => t.includes(vnd(pair.purchase_price)) && t.includes(vnd(pair.minimum_selling_price)) && t.includes('18/08/2026')))
    check(`${tag} Mentos 12x12x1,75g stays separate with ${vnd(small.minimum_selling_price)}`, peach.some(t => t.includes(vnd(small.purchase_price)) && t.includes(vnd(small.minimum_selling_price)) && /Tên gốc:.*1\.75G/i.test(t)))

    await search(page, 'banh bong lan kinh do bo nho')
    const bbl = await cardTexts(page, w)
    const bblCard = cardOf(bblId)
    check(`${tag} Kinh Đô bơ nho: 3 records -> 1 card`, bbl.length === 1 && bbl[0].includes(vnd(bblCard.purchase_price)) && bbl[0].includes(vnd(bblCard.minimum_selling_price)), bbl[0]?.replace(/\n/g, ' / '))

    await search(page, 'dau cook')
    const cook = await cardTexts(page, w)
    check(`${tag} 0 ₫ promotional line no longer hides the paid price (Dầu COOK 48.500 -> 50.000)`, cook.some(t => t.includes('48.500 ₫') && t.includes('50.000 ₫')))

    // Search: original name, display name, SKU.
    await search(page, 'KD BBL bo nho')
    check(`${tag} original supplier name of a grouped record finds the card`, (await cardTexts(page, w)).length === 1)
    await search(page, '07NH12')
    check(`${tag} SKU search works`, (await cardTexts(page, w)).length === 1)

    // Price history sheet.
    await search(page, 'keo ngam mentos vi dao')
    const restBefore = log.filter(e => e.path.startsWith('/rest/v1/')).length
    await cardWith(page, w, '18/08/2026').locator('button:has-text("Lịch sử giá")').click()
    await page.waitForSelector('#price-history-title')
    await page.waitForFunction(() => document.querySelectorAll('[aria-labelledby=price-history-title] ol li').length > 0, null, { timeout: 10000 })
    const rows = await page.evaluate(() => [...document.querySelectorAll('[aria-labelledby=price-history-title] ol li')].map(li => li.innerText))
    check(`${tag} history lists both purchases of the pair, newest first`, rows.length === 2 && rows[0].includes('18/08/2026') && rows[1].includes('07/07/2020'), rows.map(r => r.split('\n')[0]).join(' | '))
    check(`${tag} history request is a single call for both records`, log.filter(e => e.path.startsWith('/rest/v1/')).length - restBefore === 1)
    check(`${tag} history sheet fits the screen`, await page.evaluate(() => { const r = document.querySelector('[aria-labelledby=price-history-title]').getBoundingClientRect(); return r.left >= 0 && r.right <= window.innerWidth + 0.5 && r.bottom <= window.innerHeight + 0.5 }))
    await shot(page, `05-lich-su-gia-mentos-${tag}`)
    await page.click('[aria-label="Đóng lịch sử giá"]')

    await search(page, 'banh bong lan kinh do bo nho')
    await tap(page, 'button:has-text("Lịch sử giá (")')
    await page.waitForFunction(() => document.querySelectorAll('[aria-labelledby=price-history-title] ol li').length > 0, null, { timeout: 10000 })
    const bblRows = await page.evaluate(() => document.querySelectorAll('[aria-labelledby=price-history-title] ol li').length)
    check(`${tag} grouped history shows all ${bblCard.purchase_record_count} purchases of the 3 records`, bblRows === bblCard.purchase_record_count, String(bblRows))
    await shot(page, `06-lich-su-gia-banh-bong-lan-${tag}`)
    await page.click('[aria-label="Đóng lịch sử giá"]')

    // One information action for the whole screen.
    await page.click('[aria-label="Cách tính giá bán tối thiểu"]')
    const info = await page.evaluate(() => document.querySelector('[aria-labelledby=pricing-info-title]')?.innerText || '')
    check(`${tag} info sheet explains the fixed rule once`, info.includes('98,5%') && info.includes('1.000') && info.includes('15.000'))
    await shot(page, `07-cach-tinh-${tag}`)
    await page.keyboard.press('Escape')

    // Bottom navigation must not cover the pagination.
    await search(page, '')
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await page.waitForTimeout(200)
    const overlap = await page.evaluate(() => {
      const pager = [...document.querySelectorAll('button')].find(b => b.textContent === '⏭')
      const nav = [...document.querySelectorAll('nav')].find(n => getComputedStyle(n).position === 'fixed' && n.getBoundingClientRect().top > window.innerHeight / 2)
      if (!pager || !nav) return false
      return pager.getBoundingClientRect().bottom > nav.getBoundingClientRect().top
    })
    check(`${tag} bottom navigation does not cover the list`, !overlap)
    await shot(page, `08-cuoi-trang-${tag}`)
    check(`${tag} no console errors`, errors.filter(e => !/ERR_BLOCKED_BY_CLIENT/.test(e)).length === 0, errors.slice(0, 2).join(' | '))
    await context.close()
  }

  if (!BEFORE) {
    // Source invoice from the history sheet opens the exact invoice and line.
    for (const [w, h] of [[390, 844], [1440, 900]]) {
      const { context, page } = await open(browser, base, { viewport: [w, h] })
      await ready(page, w)
      const pair = cardOf(PEACH_PAIR)
      await search(page, 'keo ngam mentos vi dao')
      await cardWith(page, w, '18/08/2026').locator('button:has-text("Lịch sử giá")').click()
      await page.waitForFunction(() => document.querySelectorAll('[aria-labelledby=price-history-title] ol li').length === 2, null, { timeout: 10000 })
      await page.locator('[aria-labelledby=price-history-title] ol li').nth(1).locator('button:has-text("Xem HĐ")').click()
      await page.waitForURL(/nhat-ky-hoa-don/)
      const url = new URL(page.url())
      const old = snapshot.price_history.find(row => row.product_id === PEACH_PAIR)
      check(`${w}x${h} "Xem HĐ" on the older row opens that invoice and that record`, url.searchParams.get('invoiceId') === old.invoice_id && url.searchParams.get('productId') === PEACH_PAIR, url.search)
      await page.waitForTimeout(1200)
      await shot(page, `09-hoa-don-nguon-${w}x${h}`)
      await page.goBack()
      await ready(page, w)
      check(`${w}x${h} back returns to the same search`, (await page.inputValue('input[placeholder="Tìm tên hoặc mã sản phẩm"]')) === 'keo ngam mentos vi dao')
      await context.close()
    }

    // Hiding a grouped card hides each of its records (status only).
    {
      const { context, page, db, writes } = await open(browser, base, { viewport: [390, 844] })
      await ready(page, 390)
      const card = cardOf(bblId)
      await search(page, 'banh bong lan kinh do bo nho')
      await tap(page, `[aria-label="Ẩn ${card.display_name || card.product_name}"]`)
      await page.click('text=Xác nhận ẩn')
      await page.waitForTimeout(600)
      const patches = writes.filter(w => w.method === 'PATCH')
      check('hiding a grouped card sets status on each of its 3 records and nothing else', patches.length === 3 && patches.every(p => JSON.stringify(Object.keys(JSON.parse(p.body))) === '["status"]') && card.product_ids.every(id => db.tables.products.find(p => p.id === id).status === 'INACTIVE'))
      check('price history rows are untouched', JSON.stringify(db.tables.price_history) === JSON.stringify(snapshot.price_history))
      await context.close()
    }
  }

  // Load cost with measured Vietnam round trips: requests, bytes, time to cards.
  const perf = []
  for (let run = 0; run < 5; run += 1) {
    const r = (() => { let s = 17 + run; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32 } })()
    let first = true
    const latency = () => { if (first) { first = false; return COLD_RTT_MS } return MEASURED_RTT_MS[Math.floor(r() * MEASURED_RTT_MS.length)] }
    const { context, page, log } = await open(browser, base, { viewport: [390, 844], latency })
    const t0 = Date.now()
    await ready(page, 390)
    const ms = Date.now() - t0
    await page.waitForTimeout(400)
    const rest = log.filter(e => e.path.startsWith('/rest/v1/'))
    perf.push({ ms, requests: rest.length, bytes: rest.reduce((sum, e) => sum + e.bytes, 0), paths: rest.map(e => e.path.replace('/rest/v1/', '')) })
    await context.close()
  }
  const median = values => values.slice().sort((a, b) => a - b)[Math.floor(values.length / 2)]
  const summary = { medianMsToCards: median(perf.map(p => p.ms)), requests: perf[0].requests, bytes: perf[0].bytes, paths: perf[0].paths, runs: perf.map(p => p.ms) }
  console.error('PERF', JSON.stringify(summary))
  // products + price_history (two 1,000-row pages for ~1,025 rows); profiles
  // and closed_periods belong to the app shell. No RPC, no per-product calls.
  const catalogue = perf[0].paths.filter(p => p === 'products' || p.startsWith('price_history') || p.startsWith('rpc/'))
  if (!BEFORE) check('catalogue opens with a fixed, small number of requests', catalogue.length <= 3 && !catalogue.some(p => p.startsWith('rpc/')), summary.paths.join(','))

  await browser.close()
  server.close()
  fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify({ results, perf: summary }, null, 2))
  const failed = results.filter(r => !r.ok)
  console.error(`\n${results.length - failed.length}/${results.length} checks passed`)
  process.exit(failed.length ? 1 : 0)
}

main().catch(error => { console.error(error); process.exit(1) })
