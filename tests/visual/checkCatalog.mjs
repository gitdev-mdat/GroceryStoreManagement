// Usage: node tests/visual/checkCatalog.mjs <distDir> <outDir>
// End-to-end check of the product catalogue (Tra cứu giá) with display names.
// Runs the built app against the in-browser mock Supabase: every request to
// the Supabase host is answered locally and every other host is blocked, so a
// run never reads or writes the household database.
// Catalogue rows are the read-only snapshot shipped in the display-name
// manifest (real product IDs, supplier names, units); prices and invoices are
// synthetic. Two schema modes are exercised:
//   migrated   products.display_name exists (READY names applied)
//   legacy     column missing: PostgREST answers 42703, the app must fall back
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { installMockSupabase, sessionFor, PROJECT_REF, SUPABASE_URL } from '../perf/mockSupabase.mjs'
import { resolveProductGroups } from '../../src/lib/productGroups.js'
import { comparePurchasesNewestFirst } from '../../src/lib/priceHistory.js'

const { chromium } = createRequire(import.meta.url)('playwright')
const [distDir, outDir] = process.argv.slice(2)
const TODAY = '2026-11-28'
const VIEWPORTS = [[360, 640], [390, 844], [768, 1024], [1440, 900]]
const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok: Boolean(ok), detail }); console.error(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`) }

const manifest = JSON.parse(fs.readFileSync(new URL('../../artifacts/product-display-name-normalization/product-display-name-manifest.json', import.meta.url), 'utf8'))

function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32 } }
const pad = n => String(n).padStart(2, '0')

function seed({ migrated }) {
  const r = rng(5)
  const userId = 'c0ffee00-0000-4000-8000-000000000001'
  const suppliers = Array.from({ length: 6 }, (_, i) => ({ id: `5u000000-0000-4000-8000-00000000000${i}`, company_name: `Nhà phân phối thử ${i + 1}`, tax_code: String(3100000000 + i) }))
  const invoices = Array.from({ length: 60 }, (_, i) => ({
    id: `1v000000-0000-4000-8000-${String(i).padStart(12, '0')}`, serial_number: `1C26T${pad(i)}`, invoice_number: String(5000 + i),
    issue_date: `2026-${pad(6 + (i % 6))}-${pad(1 + (i % 27))}`, invoice_type: 'VAT', total_amount: 1000000 + i, notes: null,
    image_url: null, supplier_id: suppliers[i % suppliers.length].id, created_at: '2026-07-01T00:00:00Z',
  }))
  const products = manifest.rows.map(row => ({
    id: row.product_id, product_code: row.sku || null, product_name: row.original_product_name, unit: row.unit,
    status: row.product_status, group_key: row.group_key || null, created_at: '2026-06-18T00:00:00Z',
    ...(migrated ? { display_name: ['READY', 'CLEAN_EXISTING'].includes(row.status) ? row.proposed_display_name : null } : {}),
  }))
  const price_history = []
  products.forEach((p, i) => {
    const count = 1 + (i % 3)
    const base = 5000 + Math.round(r() * 200) * 100
    for (let k = 0; k < count; k += 1) {
      const inv = invoices[(i * 3 + k) % invoices.length]
      const price = base + k * 500
      price_history.push({ id: `ph${String(i).padStart(4, '0')}-${k}`, product_id: p.id, invoice_id: inv.id, import_date: inv.issue_date, quantity: 1 + k, unit_price_before_vat: price, vat_rate: 8, unit_price_after_vat: price, suggested_retail_price: Math.round(price * 1.15 / 100) * 100, is_active_price: k === count - 1, row_type: 'MUA', created_at: `2026-07-01T00:00:${pad(k)}Z` })
    }
  })
  const profiles = [{ id: userId, email: 'e2e@example.test', full_name: 'E2E Admin', role: 'ADMIN', is_active: true, created_at: '2026-06-26T00:00:00Z' }]
  return { userId, tables: { profiles, suppliers, invoices, products, price_history, sales_tickets: [], closed_periods: [], business_profiles: [] } }
}

function vatSummaries(db, status) {
  const productIds = new Set(db.products.filter(p => p.status === status).map(p => p.id))
  const byProduct = new Map()
  for (const h of db.price_history) {
    if (!productIds.has(h.product_id)) continue
    const entry = byProduct.get(h.product_id) || { product_id: h.product_id, invoices: new Set(), current: null }
    entry.invoices.add(h.invoice_id)
    if (h.is_active_price) entry.current = db.invoices.find(i => i.id === h.invoice_id)
    byProduct.set(h.product_id, entry)
  }
  return [...byProduct.values()].map(e => ({ product_id: e.product_id, vat_source_count: e.invoices.size, current_invoice_id: e.current?.id || null, current_invoice_number: e.current?.invoice_number || null, current_invoice_date: e.current?.issue_date || null }))
}

function serve(dir) {
  const server = http.createServer((req, res) => {
    let file = path.join(dir, decodeURIComponent(new URL(req.url, 'http://x').pathname))
    if (!file.startsWith(dir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dir, 'index.html')
    const ext = path.extname(file)
    const type = { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json' }[ext] || 'text/html'
    res.writeHead(200, { 'content-type': type })
    fs.createReadStream(file).pipe(res)
  })
  return new Promise(resolve => server.listen(0, () => resolve({ server, port: server.address().port })))
}

async function open(browser, base, { migrated = true, viewport = [390, 844], url = '/tra-cuu-gia' } = {}) {
  const db = seed({ migrated })
  const [w, h] = viewport
  const context = await browser.newContext({ viewport: { width: w, height: h }, serviceWorkers: 'block', deviceScaleFactor: 1, isMobile: w < 768, hasTouch: w < 768 })
  // Block every host except the local app server and the mocked Supabase host.
  await context.route(url => !url.href.startsWith(base) && !url.href.startsWith(SUPABASE_URL), route => route.abort('blockedbyclient'))
  const log = []
  await installMockSupabase(context, { db: db.tables, userId: db.userId, log, latency: () => 15 })
  const writes = []
  const productReads = []
  // Registered last, so it runs first: schema emulation, RPC and write capture.
  await context.route(`${SUPABASE_URL}/rest/v1/**`, async route => {
    const req = route.request()
    const u = new URL(req.url())
    const select = u.searchParams.get('select') || ''
    if (req.method() === 'GET' && u.pathname.endsWith('/products')) productReads.push(select)
    if (!migrated && /display_name/.test(select + (req.postData() || ''))) {
      return route.fulfill({ status: 400, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify({ code: '42703', message: 'column products.display_name does not exist', details: null, hint: null }) })
    }
    if (u.pathname.endsWith('/rpc/get_product_vat_source_summaries')) {
      const { p_status: status } = JSON.parse(req.postData() || '{}')
      return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify(vatSummaries(db.tables, status || 'ACTIVE')) })
    }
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
  return { context, page, db, log, writes, errors, productReads }
}

const isMobile = w => w < 768
const cardsSel = w => isMobile(w) ? 'div.block.md\\:hidden > div.bg-white' : 'table tbody tr'
const ready = (page, w) => page.waitForFunction(sel => document.querySelectorAll(sel).length > 0 && !document.body.innerText.includes('Đang tải...'), cardsSel(w), { timeout: 20000 })
const visibleNames = (page, w) => page.evaluate(sel => [...document.querySelectorAll(sel)].map(el => el.querySelector('.font-bold, .font-semibold')?.textContent?.trim()), cardsSel(w))
const search = async (page, q) => { await page.fill('input[placeholder="Tìm tên hoặc mã sản phẩm"]', q); await page.waitForTimeout(150) }
const tap = (page, selector) => page.locator(selector).locator('visible=true').first().click()
const bodyText = page => page.evaluate(() => document.body.innerText)
const noHScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
const row = id => manifest.rows.find(r => r.product_id === id)
// One card per verified product group (src/data/verifiedProductGroups.js).
const cardCount = status => {
  const listed = manifest.rows.filter(r => r.product_status === status).map(r => ({ id: r.product_id, unit: r.unit }))
  const groups = resolveProductGroups(listed)
  return listed.filter(p => (groups.get(p.id)?.groupId || p.id) === p.id).length
}

const CROISSANT = '97a04e11-acb1-4465-b13b-1e0b9421b066' // 7DAYS CROISSANT CHOCO 55GR X 24G
const MANUAL = manifest.rows.find(r => r.status === 'MANUAL_REVIEW' && r.product_status === 'ACTIVE')
const WITH_SKU = manifest.rows.find(r => r.sku && r.product_status === 'ACTIVE' && r.status === 'READY')

async function main() {
  fs.mkdirSync(outDir, { recursive: true })
  const { server, port } = await serve(path.resolve(distDir))
  const base = `http://localhost:${port}`
  const browser = await chromium.launch()
  const shot = (page, name) => page.screenshot({ path: path.join(outDir, `${name}.png`) })

  // ── Per viewport: load, render, search, duplicates, edit dialog ──────────
  for (const [w, h] of VIEWPORTS) {
    const tag = `${w}x${h}`
    const { context, page, errors } = await open(browser, base, { viewport: [w, h] })
    await ready(page, w)
    const text = await bodyText(page)
    const activeCount = cardCount('ACTIVE')
    check(`${tag} catalogue loads every active product (one card per verified group)`, text.includes(`${activeCount} sản phẩm`), `expected ${activeCount}`)
    const names = await visibleNames(page, w)
    const sorted = [...names].sort((a, b) => a.localeCompare(b, 'vi', { sensitivity: 'base', numeric: true }))
    check(`${tag} list is ordered by visible name`, JSON.stringify(names) === JSON.stringify(sorted), names.slice(0, 3).join(' | '))
    check(`${tag} no horizontal page scroll`, await noHScroll(page))
    await shot(page, `01-danh-muc-${tag}`)

    await search(page, 'banh sung bo 7days socola')
    const t1 = await bodyText(page)
    check(`${tag} accent-free search finds display name`, t1.includes(row(CROISSANT).proposed_display_name) && t1.includes('1 sản phẩm'), row(CROISSANT).proposed_display_name)
    check(`${tag} card does not repeat the original name when not needed`, !t1.includes('Tên gốc: 7DAYS'))

    await search(page, '7DAYS CROISSANT CHOCO')
    const t2 = await bodyText(page)
    check(`${tag} supplier-name search finds the product and shows which original matched`, t2.includes(row(CROISSANT).proposed_display_name) && t2.includes('Tên gốc: 7DAYS CROISSANT CHOCO'))
    await shot(page, `02-tim-ten-goc-${tag}`)

    await search(page, 'keo ngam mentos vi dao')
    const t3 = await bodyText(page)
    const originals = (t3.match(/Tên gốc: Kẹo ngậm MT PEACH/g) || []).length
    // 3 Mentos records: 2 verified as one product (one card), 1 kept separate.
    check(`${tag} identical display names are distinguishable`, originals === 2 && t3.includes('2 sản phẩm'), `${originals} cards show their original name`)
    check(`${tag} no horizontal scroll with long original names`, await noHScroll(page))
    await shot(page, `03-ten-trung-${tag}`)

    await search(page, 'banh sung bo 7days socola')
    await tap(page, `[aria-label="Sửa tên ${row(CROISSANT).proposed_display_name}"]`)
    await page.waitForSelector('#edit-display-name')
    const dialogText = await page.evaluate(() => document.querySelector('[role=dialog]')?.textContent || '')
    check(`${tag} edit dialog leads with the display name and hides SKU/unit inputs`, dialogText.includes('Tên hiển thị') && dialogText.includes('Tên gốc trên hóa đơn') && !(await page.$('#edit-product-code')))
    check(`${tag} edit input is focused`, await page.evaluate(() => document.activeElement?.id === 'edit-display-name'))
    await shot(page, `04-sua-ten-${tag}`)
    await page.click('text=Sửa mã, ĐVT, tên gốc')
    check(`${tag} advanced identity editing is still available`, Boolean(await page.$('#edit-product-code')) && Boolean(await page.$('#edit-product-unit')))
    await shot(page, `05-sua-nhan-dien-${tag}`)
    check(`${tag} no console errors`, errors.filter(e => !/ERR_BLOCKED_BY_CLIENT/.test(e)).length === 0, errors.slice(0, 2).join(' | '))
    await context.close()
  }

  // ── Display-name editing writes only display_name ───────────────────────
  {
    const { context, page, db, writes } = await open(browser, base, { viewport: [390, 844] })
    await ready(page, 390)
    await search(page, 'banh sung bo 7days socola')
    const before = { ...db.tables.products.find(p => p.id === CROISSANT) }
    const historyBefore = JSON.stringify(db.tables.price_history.filter(h => h.product_id === CROISSANT))
    await tap(page, `[aria-label="Sửa tên ${before.display_name}"]`)
    await page.fill('#edit-display-name', 'Bánh sừng bò 7Days socola 55g')
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => !document.querySelector('[role=dialog]'), null, { timeout: 8000 }).catch(async () => console.error('DEBUG', JSON.stringify(writes), (await bodyText(page)).slice(-400)))
    const patch = writes.filter(w => w.method === 'PATCH' && w.path.endsWith('/products'))
    const body = patch[0] ? JSON.parse(patch[0].body) : {}
    const after = db.tables.products.find(p => p.id === CROISSANT)
    check('edit sends exactly one PATCH with only display_name', patch.length === 1 && JSON.stringify(Object.keys(body)) === '["display_name"]', patch[0]?.body)
    check('edit PATCH is guarded by id and the original identity', /id=eq\.97a04e11/.test(patch[0]?.query) && /product_name=eq\./.test(patch[0]?.query) && /unit=eq\./.test(patch[0]?.query))
    check('product_name, unit, SKU, status and ID unchanged after edit', after.product_name === before.product_name && after.unit === before.unit && after.product_code === before.product_code && after.status === before.status && after.id === before.id)
    check('prices and history unchanged after edit', JSON.stringify(db.tables.price_history.filter(h => h.product_id === CROISSANT)) === historyBefore)
    await search(page, 'socola 55g 7days')
    const t = await bodyText(page)
    check('edited name shows without reloading the catalogue', t.includes('Bánh sừng bò 7Days socola 55g'))
    await shot(page, '06-sau-khi-sua-390x844')
    // Unchanged save does not write.
    await tap(page, '[aria-label="Sửa tên Bánh sừng bò 7Days socola 55g"]')
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => !document.querySelector('[role=dialog]'))
    check('saving an unchanged name makes no request', writes.filter(w => w.method === 'PATCH').length === 1)

    // "Dùng tên gốc" clears display_name back to NULL.
    await tap(page, '[aria-label="Sửa tên Bánh sừng bò 7Days socola 55g"]')
    await page.click('text=Dùng tên gốc')
    check('"Dùng tên gốc" keeps the cursor in the name field', await page.evaluate(() => document.activeElement?.id === 'edit-display-name'))
    await page.click('[role=dialog] button[type=submit]')
    await page.waitForFunction(() => !document.querySelector('[role=dialog]'))
    const last = writes.filter(w => w.method === 'PATCH').at(-1)
    check('"Dùng tên gốc" stores NULL and the card falls back to the original', JSON.parse(last.body).display_name === null && db.tables.products.find(p => p.id === CROISSANT).display_name === null)
    await search(page, '7DAYS CROISSANT CHOCO')
    check('fallback card shows product_name', (await bodyText(page)).includes(before.product_name))
    await context.close()
  }

  // ── Fallback for an unreviewed product, SKU search, non-product badge ───
  {
    const { context, page } = await open(browser, base, { viewport: [1440, 900] })
    await ready(page, 1440)
    await search(page, MANUAL.original_product_name)
    check('product without display_name shows its original name', (await bodyText(page)).includes(MANUAL.original_product_name), MANUAL.product_id)
    if (WITH_SKU) {
      await search(page, WITH_SKU.sku.toLowerCase())
      const t = await bodyText(page)
      check('SKU search finds the product', t.includes(WITH_SKU.proposed_display_name) && t.includes(WITH_SKU.sku), `${WITH_SKU.sku} → ${WITH_SKU.product_id}`)
      await shot(page, '07-tim-sku-1440x900')
    }
    await search(page, 'tich luy doanh so')
    check('accounting row is labelled as not for sale', (await bodyText(page)).includes('Chiết khấu, không bán'))
    await shot(page, '08-dong-chiet-khau-1440x900')
    await context.close()
  }

  // ── VAT source navigation and price history ─────────────────────────────
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    const { context, page, db } = await open(browser, base, { viewport: [w, h] })
    await ready(page, w)
    const grouped = new Set(resolveProductGroups(db.tables.products.filter(p => p.status === 'ACTIVE')).keys())
    const multi = db.tables.products.find(p => p.status === 'ACTIVE' && p.display_name && !grouped.has(p.id) && db.tables.price_history.filter(x => x.product_id === p.id).length === 3)
    await search(page, multi.display_name)
    await tap(page, 'button:has-text("Lịch sử giá (3)")')
    await page.waitForSelector('#price-history-title')
    await page.waitForFunction(() => document.querySelectorAll('[aria-labelledby=price-history-title] ol li').length > 0, null, { timeout: 10000 })
    const sheet = await page.evaluate(() => document.querySelector('[aria-labelledby=price-history-title]').innerText)
    const items = await page.evaluate(() => document.querySelectorAll('[aria-labelledby=price-history-title] ol li').length)
    check(`${w}x${h} price history lists all 3 purchases`, items === 3 && sheet.includes(multi.display_name), multi.id)
    await shot(page, `09-lich-su-gia-${w}x${h}`)
    await page.click('[aria-label="Đóng lịch sử giá"]')
    const latest = db.tables.price_history.filter(x => x.product_id === multi.id).sort(comparePurchasesNewestFirst)[0]
    await tap(page, 'button:has-text("VAT nguồn")')
    await page.waitForURL(/nhat-ky-hoa-don/)
    const url = new URL(page.url())
    check(`${w}x${h} VAT source opens the latest purchase invoice for this product`, url.searchParams.get('invoiceId') === latest.invoice_id && url.searchParams.get('productId') === multi.id, url.search)
    await page.waitForFunction(name => document.body.innerText.includes(name), multi.display_name, { timeout: 15000 }).catch(() => {})
    const inv = await bodyText(page)
    check(`${w}x${h} invoice view shows the display name and its original`, inv.includes(multi.display_name) && inv.includes(`Tên gốc: ${multi.product_name}`))
    await shot(page, `10-hoa-don-nguon-${w}x${h}`)
    await context.close()
  }

  // ── Active / hidden filter ──────────────────────────────────────────────
  {
    const { context, page, db } = await open(browser, base, { viewport: [390, 844] })
    await ready(page, 390)
    const hidden = cardCount('INACTIVE')
    await page.click('[role=tab]:has-text("Đã ẩn")')
    await page.waitForFunction(n => document.querySelector('[role=tab][aria-selected=true]')?.textContent === 'Đã ẩn' && document.body.innerText.includes(`${n} sản phẩm`), hidden, { timeout: 15000 }).catch(() => {})
    check('hidden tab lists inactive products only', (await bodyText(page)).includes(`${hidden} sản phẩm`), `${hidden}`)
    await shot(page, '11-da-an-390x844')
    await page.click('[role=tab]:has-text("Đang sử dụng")')
    await page.waitForFunction(() => document.querySelector('[role=tab][aria-selected=true]')?.textContent === 'Đang sử dụng' && !document.body.innerText.includes('Đang tải...'), null, { timeout: 15000 })
    await search(page, 'banh sung bo 7days socola')
    await tap(page, `[aria-label="Ẩn ${row(CROISSANT).proposed_display_name}"]`)
    await page.click('text=Xác nhận ẩn')
    await page.waitForTimeout(400)
    check('hiding a product changes only its status', db.tables.products.find(p => p.id === CROISSANT).status === 'INACTIVE' && db.tables.products.find(p => p.id === CROISSANT).display_name === row(CROISSANT).proposed_display_name)
    await context.close()
  }

  // ── Before the migration: column missing ────────────────────────────────
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    const { context, page, writes, errors, productReads } = await open(browser, base, { migrated: false, viewport: [w, h] })
    await ready(page, w)
    const t = await bodyText(page)
    const activeCount = cardCount('ACTIVE')
    check(`legacy ${w}x${h} catalogue still loads with original names`, t.includes(`${activeCount} sản phẩm`))
    await search(page, '7DAYS CROISSANT CHOCO')
    check(`legacy ${w}x${h} search on original name works`, (await bodyText(page)).includes(row(CROISSANT).original_product_name))
    await tap(page, `[aria-label="Sửa tên ${row(CROISSANT).original_product_name}"]`)
    await page.waitForSelector('#edit-display-name')
    const disabled = await page.evaluate(() => document.querySelector('#edit-display-name').disabled && document.querySelector('[role=dialog] button[type=submit]').disabled)
    check(`legacy ${w}x${h} name editor is read-only with a short notice`, disabled && (await bodyText(page)).includes('chưa có cột tên hiển thị'))
    await shot(page, `12-chua-migration-sua-${w}x${h}`)
    await page.keyboard.press('Enter')
    check(`legacy ${w}x${h} no write is attempted`, writes.length === 0)
    check(`legacy ${w}x${h} exactly one fallback read after the failed display_name read`, productReads.length === 2 && productReads[0].includes('display_name') && !productReads[1].includes('display_name'), productReads.join(' ; '))
    check(`legacy ${w}x${h} no uncaught errors`, !errors.some(e => /TypeError|ReferenceError|Uncaught/.test(e)), errors.slice(0, 2).join(' | '))
    await context.close()
  }

  // ── Request count: one catalogue read, no per-product requests ──────────
  {
    const { context, page, log } = await open(browser, base, { viewport: [1440, 900] })
    await ready(page, 1440)
    await page.waitForTimeout(500)
    const rest = log.filter(e => e.path.startsWith('/rest/v1/'))
    check('catalogue opens with a fixed number of requests (no per-product calls)', rest.length <= 6, rest.map(e => e.path.replace('/rest/v1/', '')).join(','))
    await context.close()
  }

  await browser.close()
  server.close()
  fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(results, null, 2))
  const failed = results.filter(r => !r.ok)
  console.error(`\n${results.length - failed.length}/${results.length} checks passed`)
  process.exit(failed.length ? 1 : 0)
}

main().catch(error => { console.error(error); process.exit(1) })
