// Usage: node tests/visual/checkNameLifecycle.mjs <distDir> <outDir> [invoiceImage.jpg]
//
// End-to-end check of the VAT invoice → catalog → price book name lifecycle in
// the built app. Every Supabase request is answered locally; every other host
// is blocked, so the household database is never read or written.
//
//   * Products: read-only production snapshot (real ids, supplier names,
//     display names) in tests/fixtures/name-normalization/.
//   * save_invoice: the REAL SQL (migrations 20261128092000 + 20261206090000)
//     running in PGlite; the app's REST reads are served from that database,
//     so what the screens show is what the RPC wrote.
//   * OCR: the ocr-invoice Edge Function is answered with a fixture modelled on
//     the real invoice 19848 (3 printed lines, exact text) plus labelled test
//     lines; no Gemini call is made here (see the latency benchmark script).
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { PGlite } from '@electric-sql/pglite'
import { sessionFor, PROJECT_REF, SUPABASE_URL } from '../perf/mockSupabase.mjs'

const { chromium } = createRequire(import.meta.url)('playwright')
const [distDir, outDir, invoiceImage] = process.argv.slice(2)
fs.mkdirSync(outDir, { recursive: true })
const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok: Boolean(ok), detail }); console.error(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`) }

const CSTS_ID = '80eb92da-f90a-405b-b19c-fb69a8084bdb'
const CSTS_SOURCE = 'Bánh CSTS MELON 23.5g_12p_5y26'
const CSTS_NAME = 'Bánh Custas Orion vị dưa lưới 23,5g x 12 cái'
const MANUAL_ID = '69c56e52-eb47-4fef-8b95-3f56d625b099' // "Bánh CUSTAS 12P", treated as manually named in this fixture
const MANUAL_NAME = 'Custas hộp 12 (chủ đặt tên)'
const USER = 'c0ffee00-0000-4000-8000-000000000001'
const TODAY = '2026-12-06'

const root = new URL('../../', import.meta.url)
const read = rel => fs.readFileSync(new URL(rel, root), 'utf8')
const catalog = JSON.parse(read('tests/fixtures/name-normalization/catalog-2026-12-06.json'))

// ── OCR fixtures ───────────────────────────────────────────────────────────
const ocrLine = (item_name, unit, quantity, price, extra = {}) => ({ item_name, unit, quantity, unit_price_before_vat: Math.round(price / 1.08), unit_price_after_vat: price, row_type: 'MUA', product_code: null, ...extra })
const OCR = {
  first: {
    invoice_type: 'VAT',
    invoice_info: { serial_number: '1C26TTK', invoice_number: 'E2E-19848', issue_date: '11/07/2026' },
    seller: { company_name: 'CÔNG TY TNHH THỦY KHƯƠNG', tax_code: '6400021446' },
    products: [
      // Printed on the real invoice 19848 (exact text):
      ocrLine('Bánh gạo An-Ngô 10P_4Y26', 'Bịch', 10, 14721, { display_name_candidate: 'Bánh gạo An vị ngô 10 cái', name_status: 'SUPPORTED' }),
      ocrLine('Bánh CSTS Melon 23.5g_12P_5Y26', 'Hộp', 8, 50798, { display_name_candidate: CSTS_NAME, name_status: 'SUPPORTED' }),
      ocrLine('BánhSwing Tacos 28G_03Y26_100P', 'Gói', 10, 4997, { display_name_candidate: 'Snack Swing vị Tacos 28g', name_status: 'SUPPORTED' }),
      // Test lines (not on the paper invoice):
      ocrLine('Bánh CUSTAS 12P', 'Hộp', 2, 47035, { display_name_candidate: 'Bánh bông lan Custas 12 cái', name_status: 'SUPPORTED' }),
      ocrLine('Bánh CSTS CHOCO 23.5g_12P_5Y26', 'Hộp', 4, 50798, { product_code: 'E2E-CSTS-CHOCO', display_name_candidate: 'Bánh Custas Orion vị socola 23,5g x 12 cái', name_status: 'SUPPORTED' }),
      ocrLine('Bánh TNS BBQ wc_32g_3y26', 'Gói', 10, 5400, { product_code: 'E2E-TNS-BBQ', display_name_candidate: null, name_status: 'UNCERTAIN' }),
    ],
    summary: { total_amount: 1234567 },
  },
}
OCR.second = { ...OCR.first, invoice_info: { ...OCR.first.invoice_info, invoice_number: 'E2E-20001' },
  products: [ocrLine('Bánh CSTS Melon 23.5g_12P_5Y26', 'Hộp', 6, 52000, { display_name_candidate: 'Bánh Custas dưa lưới 23,5g x 12 cái', name_status: 'SUPPORTED' })] }
// Response of the current production schema (no name fields): must still save.
OCR.legacy = { ...OCR.first, invoice_info: { ...OCR.first.invoice_info, invoice_number: 'E2E-30001' },
  products: [ocrLine('Bánh gạo An-Ngô 10P_4Y26', 'Bịch', 5, 14721)] }

// ── Database (real RPC SQL in PGlite) ────────────────────────────────────────
async function createDb() {
  const db = new PGlite()
  await db.exec(`
    create role authenticated; create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select '${USER}'::uuid $$;
    create table public.suppliers (id uuid primary key default gen_random_uuid(), tax_code text unique, company_name text, created_at timestamptz default now());
    create table public.invoices (id uuid primary key default gen_random_uuid(), invoice_type varchar, serial_number text, invoice_number text,
      issue_date date, total_amount numeric, subtotal_amount numeric, vat_amount numeric, notes text, supplier_id uuid, image_url text, created_by uuid,
      created_at timestamptz default clock_timestamp(), updated_at timestamptz);
    create table public.products (id uuid primary key default gen_random_uuid(), product_name text not null, unit text not null,
      status text, first_seen_date date, group_key text, product_code text, display_name text,
      created_at timestamptz default now(), updated_at timestamptz);
    create table public.price_history (id uuid primary key default gen_random_uuid(), product_id uuid not null references public.products(id),
      invoice_id uuid references public.invoices(id), import_date date, unit_price_after_vat numeric, quantity numeric, row_type text,
      suggested_retail_price numeric, is_active_price boolean, created_at timestamptz default clock_timestamp());
  `)
  for (const p of catalog) {
    await db.query('insert into public.products (id, product_name, unit, status, group_key, product_code, display_name) values ($1,$2,$3,$4,$5,$6,$7)',
      [p.id, p.n, p.u, p.s, p.g, p.c, p.d])
  }
  await db.exec(read('supabase/migrations/20261128092000_invoice_atomic_save.sql'))
  await db.exec(read('supabase/migrations/20261206090000_product_display_name_lifecycle.sql'))
  await db.query(`update public.products set display_name = $1, display_name_source = 'MANUAL' where id = $2`, [MANUAL_NAME, MANUAL_ID])
  // One earlier purchase per product so the price book has prices.
  const sup = (await db.query(`insert into public.suppliers (tax_code, company_name) values ('6400021446', 'CÔNG TY TNHH THỦY KHƯƠNG') returning id`)).rows[0].id
  const inv = (await db.query(`insert into public.invoices (invoice_type, invoice_number, issue_date, total_amount, supplier_id) values ('VAT', 'SEED-1', '2026-07-01', 1, $1) returning id`, [sup])).rows[0].id
  await db.exec(`insert into public.price_history (product_id, invoice_id, import_date, unit_price_after_vat, quantity, row_type, is_active_price)
    select id, '${inv}', '2026-07-01', 10000 + (abs(hashtext(id::text)) % 400) * 100, 1, 'MUA', true from public.products`)
  return db
}

async function tables(db) {
  const q = async sql => (await db.query(sql)).rows.map(row => JSON.parse(JSON.stringify(row)))
  return {
    profiles: [{ id: USER, email: 'e2e@example.test', full_name: 'E2E Admin', role: 'ADMIN', is_active: true, created_at: '2026-06-26T00:00:00Z' }],
    products: await q('select * from public.products'),
    price_history: await q('select ph.*, ph.import_date::text as import_date from public.price_history ph'),
    invoices: await q('select *, issue_date::text as issue_date from public.invoices'),
    suppliers: await q('select * from public.suppliers'),
    sales_tickets: [], closed_periods: [], business_profiles: [],
  }
}

// ── Minimal PostgREST over the snapshot tables ───────────────────────────────
function filterRows(rows, params) {
  let out = rows
  for (const [key, raw] of params) {
    if (['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'].includes(key)) continue
    const [op, ...rest] = raw.split('.')
    const value = rest.join('.')
    if (op === 'eq') out = out.filter(row => String(row[key]) === value)
    else if (op === 'neq') out = out.filter(row => String(row[key]) !== value)
    else if (op === 'is') out = out.filter(row => (value === 'null' ? row[key] == null : String(row[key]) === value))
    else if (op === 'in') { const set = new Set(value.replace(/^\(|\)$/g, '').split(',').map(v => v.replace(/"/g, ''))); out = out.filter(row => set.has(String(row[key]))) }
    else if (op === 'gte') out = out.filter(row => String(row[key]) >= value)
    else if (op === 'lte') out = out.filter(row => String(row[key]) <= value)
    else if (op === 'lt') out = out.filter(row => String(row[key]) < value)
  }
  return out
}
function project(t, table, row, select) {
  if (!select || select === '*') return row
  const out = {}
  const parts = []
  let depth = 0; let cur = ''
  for (const ch of select) { if (ch === '(') depth++; if (ch === ')') depth--; if (ch === ',' && depth === 0) { parts.push(cur.trim()); cur = '' } else cur += ch }
  if (cur.trim()) parts.push(cur.trim())
  for (const part of parts) {
    const nested = part.match(/^(\w+)(?:!\w+)?\((.*)\)$/)
    if (nested) {
      const [, rel, inner] = nested
      const fk = { invoices: 'invoice_id', products: 'product_id', suppliers: 'supplier_id' }[rel]
      const target = t[rel]?.find(r => r.id === row[fk])
      out[rel] = target ? project(t, rel, target, inner) : null
    } else if (part === '*') Object.assign(out, row)
    else out[part] = row[part] ?? null
  }
  return out
}

async function startServer(dir) {
  const server = http.createServer((req, res) => {
    let file = path.join(dir, decodeURIComponent(new URL(req.url, 'http://x').pathname))
    if (!file.startsWith(dir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dir, 'index.html')
    const type = { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json' }[path.extname(file)] || 'text/html'
    res.writeHead(200, { 'content-type': type })
    fs.createReadStream(file).pipe(res)
  })
  await new Promise(resolve => server.listen(0, resolve))
  return { server, base: `http://127.0.0.1:${server.address().port}` }
}

const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' }

async function openApp(browser, base, db, state, { width = 390, height = 844 } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block', deviceScaleFactor: 2, isMobile: width < 768, hasTouch: width < 768 })
  await context.route(url => !url.href.startsWith(base) && !url.href.startsWith(SUPABASE_URL), route => route.abort('blockedbyclient'))
  await context.route(`${SUPABASE_URL}/**`, async route => {
    const req = route.request()
    const url = new URL(req.url())
    const method = req.method()
    const reply = (status, body) => route.fulfill({ status, headers: { ...cors, 'content-type': 'application/json' }, body: body === undefined ? '' : JSON.stringify(body) })
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
    const p = url.pathname
    if (p.startsWith('/auth/v1/user')) return reply(200, sessionFor(USER).user)
    if (p.startsWith('/auth/v1/token')) return reply(200, sessionFor(USER))
    if (p.startsWith('/functions/v1/ocr-invoice')) {
      state.ocrCalls += 1
      if (state.ocrMode === 'fail') return reply(503, { error: 'Gemini trả lỗi 503', status: 503 })
      return reply(200, { data: OCR[state.ocrMode] })
    }
    if (p.startsWith('/storage/v1/object')) return reply(200, { Key: 'invoice-images/e2e.jpg' })
    if (p === '/rest/v1/rpc/save_invoice') {
      const body = JSON.parse(req.postData() || '{}')
      state.rpcPayloads.push(body)
      try {
        const r = await db.query('select public.save_invoice($1::jsonb, $2::jsonb, $3) as r', [JSON.stringify(body.p_invoice), JSON.stringify(body.p_lines), Boolean(body.p_allow_duplicate)])
        state.t = await tables(db)
        return reply(200, r.rows[0].r)
      } catch (error) {
        return reply(400, { code: 'P0001', message: error.message })
      }
    }
    if (p.startsWith('/rest/v1/rpc/')) return reply(200, [])
    const table = p.replace('/rest/v1/', '')
    const rows = state.t[table]
    if (!rows) return reply(404, { message: `relation ${table} does not exist` })
    const params = url.searchParams
    const single = (req.headers()['accept'] || '').includes('vnd.pgrst.object')
    const select = params.get('select') || '*'
    if (method === 'GET') {
      let out = filterRows(rows, params)
      const offset = Number(params.get('offset') || 0)
      const limit = params.has('limit') ? Number(params.get('limit')) : 1000
      out = out.slice(offset, offset + Math.min(limit, 1000)).map(row => project(state.t, table, row, select))
      const range = req.headers()['range']
      if (range) { const [a, b] = range.split('-').map(Number); out = filterRows(rows, params).slice(a, b + 1).map(row => project(state.t, table, row, select)) }
      if (single) return out.length === 1 ? reply(200, out[0]) : reply(406, { message: 'no rows' })
      return reply(200, out)
    }
    if (method === 'PATCH' && table === 'products') {
      const patch = JSON.parse(req.postData() || '{}')
      const hit = filterRows(rows, params)
      for (const row of hit) {
        const sets = Object.keys(patch).map((k, i) => `${k} = $${i + 2}`).join(', ')
        await db.query(`update public.products set ${sets} where id = $1`, [row.id, ...Object.values(patch)])
      }
      state.t = await tables(db)
      const out = filterRows(state.t.products, new URLSearchParams([['id', `eq.${hit[0]?.id}`]])).map(row => project(state.t, table, row, select))
      return reply(200, single ? out[0] ?? null : out)
    }
    return reply(405, {})
  })
  await context.addInitScript(([key, value, fixed]) => {
    localStorage.setItem(key, value)
    const RealDate = Date
    const offset = new RealDate(fixed).getTime() - RealDate.now()
    class FixedDate extends RealDate { constructor(...a) { super(...(a.length ? a : [RealDate.now() + offset])) } static now() { return RealDate.now() + offset } }
    globalThis.Date = FixedDate
  }, [`sb-${PROJECT_REF}-auth-token`, JSON.stringify(sessionFor(USER)), `${TODAY}T09:00:00+07:00`])
  const page = await context.newPage()
  const errors = []
  // Requests to non-Supabase hosts (fonts etc.) are blocked on purpose.
  page.on('console', m => { if (m.type() === 'error' && !m.text().includes('ERR_BLOCKED_BY_CLIENT')) errors.push(m.text()) })
  page.on('pageerror', e => errors.push(String(e)))
  page.on('dialog', d => d.dismiss())
  return { context, page, errors }
}

async function importInvoice(page, base, state, mode, shot) {
  state.ocrMode = mode
  await page.goto(`${base}/hoa-don`)
  await page.waitForSelector('input[type="file"]', { state: 'attached', timeout: 20000 }).catch(async error => {
    await page.screenshot({ path: path.join(outDir, 'debug-hoa-don.png') })
    console.error((await page.locator('body').innerText()).slice(0, 500))
    throw error
  })
  await page.setInputFiles('input[type="file"]', invoiceImage || path.join(process.cwd(), 'tests/fixtures/visual-lookup/' + fs.readdirSync('tests/fixtures/visual-lookup').find(f => f.endsWith('.jpg'))))
  await page.waitForFunction(() => document.body.innerText.includes('Mặt hàng'), null, { timeout: 30000 })
  await page.waitForTimeout(800) // catalog for the name preview (1 request)
  if (shot) await page.locator('text=Mặt hàng').first().scrollIntoViewIfNeeded().then(() => page.screenshot({ path: path.join(outDir, shot), fullPage: true }))
}

async function saveInvoice(page) {
  await page.locator('button[type="submit"]:visible', { hasText: 'Lưu hóa đơn' }).first().click()
  for (let i = 0; i < 6; i += 1) {
    await page.waitForTimeout(700)
    const confirm = page.locator('button:visible', { hasText: 'Xác nhận tạo sản phẩm mới' })
    if (await confirm.count()) { await confirm.first().click(); continue }
    if (await page.locator('text=Đã lưu hóa đơn').count()) break
  }
  await page.waitForFunction(() => /Đã lưu hóa đơn/.test(document.body.innerText), null, { timeout: 15000 }).catch(() => {})
}

async function main() {
  const db = await createDb()
  const state = { t: await tables(db), ocrMode: 'first', ocrCalls: 0, rpcPayloads: [] }
  const { server, base } = await startServer(path.resolve(distDir))
  const browser = await chromium.launch()
  try {
    const before = state.t.products.find(p => p.id === CSTS_ID)
    check('fixture: CSTS MELON has no display name before import', before.display_name === null && before.product_name === CSTS_SOURCE)

    // ── Import invoice 1 (scenarios A-new, B, C, D) ──
    const { page, errors, context } = await openApp(browser, base, db, state)
    await importInvoice(page, base, state, 'first', '01-hoa-don-ten-hien-thi-390.png')
    const fields = await page.$$eval('[data-testid="display-name-field"] input', els => els.filter(e => e.offsetParent).map(e => e.value))
    const existing = await page.$$eval('[data-testid="display-name-existing"]', els => els.filter(e => e.offsetParent).map(e => e.textContent))
    check('review: CSTS line proposes the Vietnamese name', fields.includes(CSTS_NAME), JSON.stringify(fields))
    check('review: new Custas choco line proposes its name', fields.includes('Bánh Custas Orion vị socola 23,5g x 12 cái'))
    check('review: manual name shown read-only', existing.some(t => t.includes(MANUAL_NAME)), JSON.stringify(existing))
    check('review: known product keeps its name (An vị ngô)', existing.some(t => t.includes('Bánh gạo An vị ngô nướng bơ')))
    const flagged = await page.$$eval('[data-testid="display-name-field"]', els => els.filter(e => e.offsetParent).map(e => e.textContent))
    check('review: uncertain line flagged "Tên cần kiểm tra"', flagged.some(t => t.includes('Tên cần kiểm tra')))
    const descriptions = await page.$$eval('input[type="text"]', els => els.filter(e => e.offsetParent).map(e => e.value))
    check('review: original description untouched', descriptions.includes('Bánh CSTS Melon 23.5g_12P_5Y26'))
    await saveInvoice(page)
    await page.screenshot({ path: path.join(outDir, '02-da-luu-390.png') })
    const payload = state.rpcPayloads.at(-1)
    check('save: one RPC call for the whole invoice', state.rpcPayloads.length === 1)
    const cstsLine = payload?.p_lines?.find(l => l.product_id === CSTS_ID)
    check('save: CSTS line keeps its UUID and sends the name', cstsLine?.display_name === CSTS_NAME)
    let after = state.t.products.find(p => p.id === CSTS_ID)
    check('B: CSTS display_name persisted (AUTO), product_name unchanged', after.display_name === CSTS_NAME && after.display_name_source === 'AUTO' && after.product_name === CSTS_SOURCE)
    const choco = state.t.products.find(p => p.product_name === 'Bánh CSTS CHOCO 23.5g_12P_5Y26')
    check('A(new): new product created with source name + display name', choco && choco.display_name === 'Bánh Custas Orion vị socola 23,5g x 12 cái' && choco.display_name_source === 'AUTO')
    const tns = state.t.products.find(p => p.product_name === 'Bánh TNS BBQ wc_32g_3y26')
    check('D: ambiguous product saved without an invented name', tns && tns.display_name === null)
    check('C: manual name untouched', state.t.products.find(p => p.id === MANUAL_ID).display_name === MANUAL_NAME)
    const cstsPrices = state.t.price_history.filter(h => h.product_id === CSTS_ID).map(h => Number(h.unit_price_after_vat))
    check('purchase price recorded exactly', cstsPrices.includes(50798), JSON.stringify(cstsPrices))

    // ── Price book (scenario E) ──
    await page.goto(`${base}/tra-cuu-gia`)
    await page.waitForSelector('input[placeholder="Tìm tên hoặc mã sản phẩm"]', { timeout: 20000 })
    await page.waitForFunction(() => !document.body.innerText.includes('Đang tải...'), null, { timeout: 20000 })
    await page.fill('input[placeholder="Tìm tên hoặc mã sản phẩm"]', 'custas dua luoi')
    await page.waitForTimeout(300)
    const text = await page.locator('main').innerText().catch(() => page.locator('body').innerText())
    check('E: "custas dua luoi" finds the corrected product', text.includes(CSTS_NAME))
    check('E: latest price and minimum price shown', /50\.798/.test(text) && /52\.000/.test(text), '')
    await page.screenshot({ path: path.join(outDir, '03-tra-cuu-custas-dua-luoi-390.png') })
    await page.fill('input[placeholder="Tìm tên hoặc mã sản phẩm"]', 'csts melon')
    await page.waitForTimeout(300)
    check('E: original supplier text still finds it', (await page.locator('body').innerText()).includes(CSTS_NAME))
    await page.fill('input[placeholder="Tìm tên hoặc mã sản phẩm"]', '')
    const chip = page.locator('button[aria-pressed]', { hasText: 'Tên cần kiểm tra' })
    check('filter chip "Tên cần kiểm tra" visible', await chip.count() === 1)
    await chip.click()
    await page.waitForTimeout(300)
    const reviewText = await page.locator('body').innerText()
    check('filter lists the uncertain new product', reviewText.includes('Bánh TNS BBQ wc_32g_3y26'))
    check('filter does not list the corrected product', !reviewText.includes(CSTS_NAME))
    await page.screenshot({ path: path.join(outDir, '04-loc-ten-can-kiem-tra-390.png') })
    check('no page errors (invoice + price book, 390px)', errors.length === 0, errors.join(' | ').slice(0, 300))
    await context.close()

    // ── Scenario B (second invoice for the same product) ──
    const s2 = await openApp(browser, base, db, state)
    const productCount = state.t.products.length
    await importInvoice(s2.page, base, state, 'second', '05-hoa-don-lan-2-390.png')
    const existing2 = await s2.page.$$eval('[data-testid="display-name-existing"]', els => els.filter(e => e.offsetParent).map(e => e.textContent))
    check('B: second invoice shows the saved name instead of proposing a new one', existing2.some(t => t.includes(CSTS_NAME)), JSON.stringify(existing2))
    await saveInvoice(s2.page)
    after = state.t.products.find(p => p.id === CSTS_ID)
    check('B: same UUID reused, name kept, no duplicate product', after.display_name === CSTS_NAME && state.t.products.length === productCount)
    const prices2 = state.t.price_history.filter(h => h.product_id === CSTS_ID)
    check('B: new purchase price recorded and is the active one', prices2.some(h => Number(h.unit_price_after_vat) === 52000 && h.is_active_price))
    await s2.context.close()

    // ── Scenario G (OCR failure, then a response without name fields) ──
    const s3 = await openApp(browser, base, db, state)
    state.ocrMode = 'fail'
    await s3.page.goto(`${base}/hoa-don`)
    await s3.page.waitForSelector('input[type="file"]', { state: 'attached', timeout: 20000 })
    await s3.page.setInputFiles('input[type="file"]', invoiceImage || path.join(process.cwd(), 'tests/fixtures/visual-lookup/' + fs.readdirSync('tests/fixtures/visual-lookup').find(f => f.endsWith('.jpg'))))
    await s3.page.waitForTimeout(9000)
    await s3.page.screenshot({ path: path.join(outDir, '06-loi-ocr-390.png') })
    check('G: OCR outage shows an error and keeps the form usable', /lỗi|thử lại|bận/i.test(await s3.page.locator('body').innerText()))
    await importInvoice(s3.page, base, state, 'legacy', null)
    await saveInvoice(s3.page)
    check('G: response without name fields still saves the invoice', state.rpcPayloads.at(-1)?.p_invoice?.invoice_number === 'E2E-30001' && /Đã lưu hóa đơn/.test(await s3.page.locator('body').innerText()))
    await s3.context.close()

    // ── Desktop screenshots ──
    const s4 = await openApp(browser, base, db, state, { width: 1440, height: 900 })
    state.ocrMode = 'first'
    await importInvoice(s4.page, base, state, 'first', '07-hoa-don-ten-hien-thi-1440.png')
    await s4.page.goto(`${base}/tra-cuu-gia`)
    await s4.page.waitForSelector('input[placeholder="Tìm tên hoặc mã sản phẩm"]', { timeout: 20000 })
    await s4.page.waitForFunction(() => !document.body.innerText.includes('Đang tải...'), null, { timeout: 20000 })
    await s4.page.fill('input[placeholder="Tìm tên hoặc mã sản phẩm"]', 'custas')
    await s4.page.waitForTimeout(300)
    await s4.page.screenshot({ path: path.join(outDir, '08-tra-cuu-custas-1440.png') })
    const overflow = await s4.page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
    check('1440: no horizontal scroll', !overflow)
    check('no page errors (1440px)', s4.errors.length === 0, s4.errors.join(' | ').slice(0, 300))
    await s4.context.close()
  } finally {
    await browser.close()
    server.close()
    await db.close()
  }
  fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify({ date: TODAY, passed: results.filter(r => r.ok).length, total: results.length, results }, null, 2))
  console.log(`${results.filter(r => r.ok).length}/${results.length} passed`)
  if (results.some(r => !r.ok)) process.exitCode = 1
}

main().catch(error => { console.error(error); process.exit(1) })
