// Usage: REPORT_SNAPSHOT_DIR=… node tests/visual/shootReport.mjs <distDir> <outDir> [real|dense]
// Screenshots /bao-cao (month → day → year) at the audit viewports against
// the in-browser mock Supabase and records, per step, the Supabase requests,
// time until the figures are on screen, page height, horizontal overflow and
// console errors (<outDir>/results.json).
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { installMockSupabase, sessionFor, PROJECT_REF } from '../perf/mockSupabase.mjs'
import { buildDataset } from './reportData.mjs'

const { chromium } = createRequire(import.meta.url)('playwright')
const [distDir, outDir, kind = 'real'] = process.argv.slice(2)
export const TODAY = process.env.TODAY || '2026-11-29'
const VIEWPORTS = (process.env.VP || '360x640,390x844,430x932,768x1024,1440x900,1920x1080').split(',').map(s => s.split('x').map(Number))

export function serve(dir) {
  const server = http.createServer((req, res) => {
    let file = path.join(dir, decodeURIComponent(new URL(req.url, 'http://x').pathname))
    if (!file.startsWith(dir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dir, 'index.html')
    const type = { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.mjs': 'text/javascript', '.json': 'application/json', '.webmanifest': 'application/manifest+json' }[path.extname(file)] || 'text/html'
    res.writeHead(200, { 'content-type': type })
    fs.createReadStream(file).pipe(res)
  })
  return new Promise(resolve => server.listen(0, () => resolve({ server, port: server.address().port })))
}

export async function openContext(browser, [w, h], { kind, latency = () => 240, fail, today = TODAY } = {}) {
  const db = buildDataset(kind, { today })
  const log = []
  const context = await browser.newContext({ viewport: { width: w, height: h }, serviceWorkers: 'block', deviceScaleFactor: 1, isMobile: w < 768, hasTouch: w < 768 })
  await installMockSupabase(context, { db: db.tables, userId: db.userId, log, latency, fail })
  await context.addInitScript(([key, value, fixed]) => {
    localStorage.setItem(key, value)
    const RealDate = Date
    const offset = new RealDate(fixed).getTime() - RealDate.now()
    class FixedDate extends RealDate { constructor(...a) { super(...(a.length ? a : [RealDate.now() + offset])) } static now() { return RealDate.now() + offset } }
    globalThis.Date = FixedDate
  }, [`sb-${PROJECT_REF}-auth-token`, JSON.stringify(sessionFor(db.userId)), `${today}T10:00:00+07:00`])
  const page = await context.newPage()
  const errors = []
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
  page.on('pageerror', e => errors.push(String(e)))
  page.on('dialog', d => d.dismiss())
  return { context, page, log, errors, db }
}

/** Waits until no Supabase request has been in flight for `quiet` ms. */
export async function settle(page, log, quiet = 400) {
  const start = Date.now()
  let lastLen = -1; let stableSince = Date.now()
  while (Date.now() - start < 8000) {
    const pending = log.some(e => e.status === 0)
    if (log.length !== lastLen || pending) { lastLen = log.length; stableSince = Date.now() }
    if (!pending && Date.now() - stableSince >= quiet) break
    await page.waitForTimeout(50)
  }
  await page.waitForTimeout(150)
}

export const metrics = (page) => page.evaluate(() => {
  const nav = document.querySelector('nav[aria-label="Điều hướng chính"], nav.fixed.bottom-0, nav[class*="bottom-0"]')
  return { scrollH: document.documentElement.scrollHeight, overflowX: document.documentElement.scrollWidth > window.innerWidth + 1 }
})

async function main() {
  fs.mkdirSync(outDir, { recursive: true })
  const { server, port } = await serve(path.resolve(distDir))
  const base = `http://localhost:${port}`
  const browser = await chromium.launch()
  const results = []
  for (const vp of VIEWPORTS) {
    const { context, page, log, errors } = await openContext(browser, vp, { kind })
    const tag = `${vp[0]}x${vp[1]}`
    const step = async (name, action) => {
      const before = log.length
      const t = Date.now()
      await action()
      await settle(page, log)
      const ms = Date.now() - t
      await page.screenshot({ path: path.join(outDir, `${name}-${tag}.png`) })
      if (vp[0] === 390) await page.screenshot({ path: path.join(outDir, `${name}-${tag}-full.png`), fullPage: true })
      results.push({ step: name, viewport: tag, requests: log.length - before, settleMs: ms, ...(await metrics(page)), errors: [...errors] })
      errors.length = 0
    }
    await step('thang', async () => { await page.goto(`${base}/bao-cao`) })
    await step('ngay', () => page.getByRole('button', { name: 'Ngày', exact: true }).click())
    await step('nam', () => page.getByRole('button', { name: 'Năm', exact: true }).click())
    await context.close()
  }
  fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify({ kind, today: TODAY, results }, null, 1))
  for (const r of results) console.log(`${r.viewport}\t${r.step}\treq=${r.requests}\tms=${r.settleMs}\th=${r.scrollH}\tox=${r.overflowX}\terr=${r.errors.length}${r.errors.length ? ' ' + r.errors[0].slice(0, 120) : ''}`)
  await browser.close(); server.close()
}
if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) main().catch(e => { console.error(e); process.exit(1) })
