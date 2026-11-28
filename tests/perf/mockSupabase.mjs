// In-browser Supabase stand-in for performance and regression runs.
// Every request to the Supabase host is answered here, so a run can never read
// or write the real household database. Latency is sampled from round trips
// measured from the owner's network in Vietnam to the production project
// (28/11/2026, 25 sequential GETs: p50 244 ms, p95 344 ms, first/cold 1263 ms).

export const SUPABASE_URL = 'https://ceirscuxoztpqugioero.supabase.co'
export const PROJECT_REF = 'ceirscuxoztpqugioero'
export const MEASURED_RTT_MS = [267, 278, 344, 250, 241, 230, 250, 268, 255, 239, 265, 228, 246, 214, 259, 218, 219, 228, 219, 244, 225, 258, 213, 223]
export const COLD_RTT_MS = 1263

function rng(seed) {
  let s = seed >>> 0
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32 }
}

const uuid = (r) => 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(r() * 16).toString(16))
const pad = (n) => String(n).padStart(2, '0')

/** Synthetic data with the production table sizes (no real records are copied). */
export function seedData({ today = '2026-11-28', seed = 7 } = {}) {
  const r = rng(seed)
  const userId = 'c0ffee00-0000-4000-8000-000000000001'
  const profiles = [{ id: userId, email: 'perf@example.test', full_name: 'Perf Admin', role: 'ADMIN', is_active: true, created_at: '2026-06-26T00:00:00Z' }]
  const suppliers = Array.from({ length: 37 }, (_, i) => ({ id: uuid(r), company_name: `Công ty TNHH Thử nghiệm ${i + 1}`, tax_code: String(3100000000 + i) }))
  const invoices = Array.from({ length: 217 }, (_, i) => {
    const month = 6 + (i % 6)
    const s = suppliers[i % suppliers.length]
    return { id: uuid(r), serial_number: `1C26T${pad(i % 90)}`, invoice_number: String(1000 + i), issue_date: `2026-${pad(month)}-${pad(1 + (i % 27))}`, invoice_type: i % 5 === 0 ? 'RETAIL' : 'VAT', total_amount: Math.round(r() * 5e6), notes: null, image_url: `https://example.test/invoice-${i}.jpg`, supplier_id: s.id, created_at: '2026-07-01T00:00:00Z' }
  })
  const products = Array.from({ length: 653 }, (_, i) => ({ id: uuid(r), product_code: `SP${pad(i)}`, product_name: `${['Dầu ăn', 'Nước mắm', 'Bột giặt', 'Sữa tươi', 'Mì gói', 'Đường', 'Bánh quy'][i % 7]} loại ${i}`, unit: ['Chai', 'Gói', 'Hộp', 'Thùng'][i % 4], status: i % 40 === 0 ? 'INACTIVE' : 'ACTIVE', group_key: null, created_at: '2026-06-18T00:00:00Z' }))
  const price_history = Array.from({ length: 1025 }, (_, i) => {
    const p = products[i % products.length]
    const inv = invoices[i % invoices.length]
    return { id: uuid(r), product_id: p.id, invoice_id: inv.id, import_date: inv.issue_date, quantity: 1 + (i % 9), unit_price_before_vat: 9000 + i, vat_rate: 8, unit_price_after_vat: 10000 + i * 10, suggested_retail_price: 12000 + i * 10, is_active_price: i < 921, row_type: 'MUA', created_at: `2026-07-01T00:00:${pad(i % 60)}Z` }
  })
  // About one month of daily revenue before "today" plus scattered older days.
  const sales_tickets = []
  const [ty, tm] = today.split('-').map(Number)
  for (const [y, m, days] of [[ty, tm - 1, 30], [ty, tm, Number(today.slice(8)) - 3]]) {
    for (let d = 1; d <= days; d += 1) {
      if (d % 9 === 4) continue // a few missing days
      sales_tickets.push({ id: uuid(r), sale_date: `${y}-${pad(m)}-${pad(d)}`, total_amount: 1000 * Math.round(2000 + r() * 6000), notes: `Doanh thu bán lẻ tạp hóa ngày ${pad(d)}/${pad(m)}/${y} theo bảng kê ngày ${pad(d)}/${pad(m)}/${y}`, group_key: null, created_at: '2026-11-01T00:00:00Z' })
    }
  }
  return { userId, tables: { profiles, suppliers, invoices, products, price_history, sales_tickets, closed_periods: [], business_profiles: [] } }
}

function fakeJwt(sub) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
  return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub, role: 'authenticated', exp: 4102444800, aud: 'authenticated' })}.sig`
}

export function sessionFor(userId) {
  return {
    access_token: fakeJwt(userId), refresh_token: 'perf-refresh', token_type: 'bearer', expires_in: 3600,
    expires_at: 4102444800,
    user: { id: userId, aud: 'authenticated', role: 'authenticated', email: 'perf@example.test', app_metadata: {}, user_metadata: {} },
  }
}

// ── tiny PostgREST ───────────────────────────────────────────────────────────
function splitTop(list) {
  const out = []; let depth = 0; let cur = ''
  for (const ch of list) {
    if (ch === '(') depth += 1
    if (ch === ')') depth -= 1
    if (ch === ',' && depth === 0) { out.push(cur); cur = '' } else cur += ch
  }
  if (cur) out.push(cur)
  return out.map(s => s.trim()).filter(Boolean)
}

const RELATIONS = {
  invoices: { suppliers: ['suppliers', 'supplier_id'] },
  price_history: { invoices: ['invoices', 'invoice_id'], products: ['products', 'product_id'] },
}

function project(db, table, row, select) {
  const cols = splitTop(select || '*')
  const out = {}
  for (const col of cols) {
    const m = /^(\w+)\((.*)\)$/.exec(col)
    if (m) {
      const [target, fk] = RELATIONS[table]?.[m[1]] || []
      const ref = target && db[target].find(x => x.id === row[fk])
      out[m[1]] = ref ? project(db, target, ref, m[2]) : null
    } else if (col === '*') Object.assign(out, row)
    else out[col] = row[col] ?? null
  }
  return out
}

function parseValue(v) { return v === 'true' ? true : v === 'false' ? false : v === 'null' ? null : v }

function matches(row, key, expr) {
  const i = expr.indexOf('.')
  const op = expr.slice(0, i); const raw = expr.slice(i + 1)
  const val = row[key]
  switch (op) {
    case 'eq': return String(val) === String(parseValue(raw)) || val === parseValue(raw)
    case 'neq': return String(val) !== String(raw)
    case 'gte': return val != null && String(val) >= raw
    case 'gt': return val != null && String(val) > raw
    case 'lte': return val != null && String(val) <= raw
    case 'lt': return val != null && String(val) < raw
    case 'is': return raw === 'null' ? val == null : val === parseValue(raw)
    case 'in': return raw.replace(/^\(|\)$/g, '').split(',').map(s => s.replace(/^"|"$/g, '')).includes(String(val))
    default: return true
  }
}

const RESERVED = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'])

function filterRows(rows, params) {
  return rows.filter(row => [...params.entries()].every(([k, v]) => RESERVED.has(k) || matches(row, k, v)))
}

function sortRows(rows, order) {
  if (!order) return rows
  const keys = order.split(',').map(s => { const [c, dir] = s.split('.'); return [c, dir === 'desc' ? -1 : 1] })
  return [...rows].sort((a, b) => {
    for (const [c, d] of keys) { const x = a[c] ?? ''; const y = b[c] ?? ''; if (x < y) return -d; if (x > y) return d }
    return 0
  })
}

/**
 * Install the mock on a Playwright BrowserContext.
 * opts.latency(): ms to wait per request (default: sampled measured RTT)
 * opts.fail(request): return true to abort a request (network failure test)
 */
export async function installMockSupabase(context, { db, userId, latency, fail, log = [] } = {}) {
  const r = rng(11)
  let first = true
  const sample = latency || (() => {
    if (first) { first = false; return COLD_RTT_MS }
    return MEASURED_RTT_MS[Math.floor(r() * MEASURED_RTT_MS.length)]
  })
  const t0 = Date.now()
  await context.route(`${SUPABASE_URL}/**`, async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const method = req.method()
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: cors() })
    const entry = { t: Date.now() - t0, method, path: url.pathname, query: decodeURIComponent(url.search), status: 0, bytes: 0, ms: 0 }
    log.push(entry)
    const wait = sample(entry)
    await new Promise(res => setTimeout(res, wait))
    entry.ms = wait
    if (fail?.(entry)) { entry.status = 'aborted'; return route.abort('internetdisconnected') }
    const { status, body } = handle(db, userId, method, url, req)
    const text = body === undefined ? '' : JSON.stringify(body)
    entry.status = status; entry.bytes = text.length
    return route.fulfill({ status, body: text, headers: { ...cors(), 'content-type': 'application/json' } })
  })
}

function cors() {
  return { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' }
}

function handle(db, userId, method, url, req) {
  const path = url.pathname
  if (path.startsWith('/auth/v1/user')) return { status: 200, body: sessionFor(userId).user }
  if (path.startsWith('/auth/v1/token')) return { status: 200, body: sessionFor(userId) }
  if (path.startsWith('/auth/v1/logout')) return { status: 204 }
  if (path.startsWith('/rest/v1/rpc/')) return { status: 200, body: [] }
  const table = path.replace('/rest/v1/', '')
  const rows = db[table]
  if (!rows) return { status: 404, body: { message: `relation ${table} does not exist` } }
  const params = url.searchParams
  const single = (req.headers()['accept'] || '').includes('vnd.pgrst.object')
  const select = params.get('select') || '*'

  if (method === 'GET' || method === 'HEAD') {
    let out = sortRows(filterRows(rows, params), params.get('order'))
    const offset = Number(params.get('offset') || 0)
    const limit = params.has('limit') ? Number(params.get('limit')) : 1000
    out = out.slice(offset, offset + Math.min(limit, 1000)).map(row => project(db, table, row, select))
    if (single) return out.length === 1 ? { status: 200, body: out[0] } : { status: 406, body: { message: 'JSON object requested, multiple (or no) rows returned' } }
    return { status: 200, body: out }
  }
  if (method === 'POST') {
    const payload = [].concat(JSON.parse(req.postData() || '[]'))
    const onConflict = params.get('on_conflict')
    const written = payload.map(item => {
      const existing = onConflict && rows.find(row => row[onConflict] === item[onConflict])
      if (existing) { Object.assign(existing, item); return existing }
      if (table === 'sales_tickets' && rows.some(row => row.sale_date === item.sale_date)) throw Object.assign(new Error('dup'), { dup: true })
      const row = { id: `00000000-0000-4000-8000-${String(rows.length).padStart(12, '0')}`, created_at: new Date().toISOString(), ...item }
      rows.push(row)
      return row
    })
    const out = written.map(row => project(db, table, row, select))
    return { status: 201, body: single ? out[0] : out }
  }
  if (method === 'PATCH') {
    const patch = JSON.parse(req.postData() || '{}')
    const hit = filterRows(rows, params)
    hit.forEach(row => Object.assign(row, patch))
    const out = hit.map(row => project(db, table, row, select))
    return { status: 200, body: single ? out[0] : out }
  }
  if (method === 'DELETE') {
    const hit = filterRows(rows, params)
    for (const row of hit) rows.splice(rows.indexOf(row), 1)
    return { status: 200, body: hit.map(row => project(db, table, row, select)) }
  }
  return { status: 405, body: {} }
}
