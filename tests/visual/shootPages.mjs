// Usage: node tests/visual/shootPages.mjs <distDir> <outDir> [label]
// Screenshots every active page at the audit viewports against the in-browser
// mock Supabase (synthetic data, never the real household database).
// Also records the number of Supabase requests each page makes on open and
// any console errors, written to <outDir>/results.json.
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { installMockSupabase, seedData, sessionFor, PROJECT_REF } from '../perf/mockSupabase.mjs'

const { chromium } = createRequire(import.meta.url)('playwright')
const [distDir, outDir, label = 'shot'] = process.argv.slice(2)
const TODAY = '2026-11-28'
const VIEWPORTS = [[360, 640], [390, 844], [430, 932], [768, 1024], [1440, 900], [1920, 1080]]
const PAGES = (process.env.PAGES || 's1a,s1a?view=ledger,s1a?view=closeBook,s1a?view=importHistory,hoa-don,nhat-ky-hoa-don,tra-cuu-gia,bao-cao,thue-nam,ton-kho,admin/users').split(',')
const ONLY_VP = process.env.VP ? process.env.VP.split(',').map(s => s.split('x').map(Number)) : VIEWPORTS

function serve(dir) {
  const server = http.createServer((req, res) => {
    let file = path.join(dir, decodeURIComponent(new URL(req.url, 'http://x').pathname))
    if (!file.startsWith(dir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dir, 'index.html')
    const ext = path.extname(file)
    const type = { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.mjs': 'text/javascript', '.json': 'application/json' }[ext] || 'text/html'
    res.writeHead(200, { 'content-type': type })
    fs.createReadStream(file).pipe(res)
  })
  return new Promise(resolve => server.listen(0, () => resolve({ server, port: server.address().port })))
}

const slug = (p) => p.replace(/[?=/]/g, '-').replace(/-+/g, '-')

async function main() {
  fs.mkdirSync(outDir, { recursive: true })
  const { server, port } = await serve(path.resolve(distDir))
  const base = `http://localhost:${port}`
  const browser = await chromium.launch()
  const results = []
  for (const [w, h] of ONLY_VP) {
    for (const p of PAGES) {
      const db = seedData({ today: TODAY })
      db.tables.closed_periods.push({ id: 'cp1', period_month: '2026-09', created_at: '2026-10-05T00:00:00Z' })
      db.tables.business_profiles = [{ id: 'bp-1', business_name: 'Hộ kinh doanh thử', tax_code: '0000000000', address: 'Địa chỉ thử', owner_name: 'Chủ hộ (thử)' }]
      Object.assign(db.tables, { revenue_day_marks: [], tax_year_filings: [], revenue_audit_log: [] })
      const log = []
      const context = await browser.newContext({ viewport: { width: w, height: h }, serviceWorkers: 'block', deviceScaleFactor: 1, isMobile: w < 768, hasTouch: w < 768 })
      await installMockSupabase(context, { db: db.tables, userId: db.userId, log, latency: () => 20 })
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
      await page.goto(`${base}/${p}`)
      await page.waitForLoadState('networkidle').catch(() => {})
      await page.waitForTimeout(900)
      const name = `${slug(p)}-${w}x${h}`
      await page.screenshot({ path: path.join(outDir, `${name}.png`) })
      if (w === 390) await page.screenshot({ path: path.join(outDir, `${name}-full.png`), fullPage: true })
      const metrics = await page.evaluate(() => ({ scrollH: document.documentElement.scrollHeight, overflowX: document.documentElement.scrollWidth > window.innerWidth + 1 }))
      results.push({ page: p, viewport: `${w}x${h}`, requests: log.length, ...metrics, errors })
      await context.close()
    }
  }
  fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify({ label, results }, null, 1))
  for (const r of results) console.log(`${r.viewport}\t${r.page}\treq=${r.requests}\th=${r.scrollH}\tox=${r.overflowX}\terr=${r.errors.length}`)
  await browser.close(); server.close()
}
main().catch(e => { console.error(e); process.exit(1) })
