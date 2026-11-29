// Usage: BOOK_SNAPSHOT=… node tests/visual/shootBook.mjs <distDir> <outDir>
// Screenshots the S1a-HKD book (/s1a?view=ledger) at the audit viewports for
// several data states, against the in-browser mock Supabase only. Records page
// height, horizontal overflow, Supabase requests and console errors.
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { installMockSupabase, sessionFor, PROJECT_REF } from '../perf/mockSupabase.mjs'
import { buildBookDataset } from './bookData.mjs'
import { serve } from './shootReport.mjs'

const { chromium } = createRequire(import.meta.url)('playwright')
const [distDir, outDir] = process.argv.slice(2)
export const TODAY = process.env.TODAY || '2026-11-29'
const VIEWPORTS = (process.env.VP || '320x640,360x640,375x667,390x844,430x932,768x1024,1440x900,1920x1080').split(',').map(s => s.split('x').map(Number))
const STATES = (process.env.STATES || 'thang-day-du,quy-day-du,nam-day-du,thang-that,thang-trong,ten-dai').split(',')
const STATE_DEF = {
  'thang-day-du': ['dense', '/s1a?view=ledger&month=2026-11'],
  'quy-day-du': ['dense', '/s1a?view=ledger&period=quarter&year=2026&q=3'],
  'nam-day-du': ['dense', '/s1a?view=ledger&period=year&year=2026'],
  'thang-that': ['real', '/s1a?view=ledger&month=2026-07'],
  'thang-trong': ['real', '/s1a?view=ledger&month=2026-11'],
  'ten-dai': ['long', '/s1a?view=ledger&month=2026-10'],
}

export async function openBook(browser, [w, h], kind, { today = TODAY, latency = () => 60 } = {}) {
  const db = buildBookDataset(kind, { today })
  const log = []
  const context = await browser.newContext({ viewport: { width: w, height: h }, serviceWorkers: 'block', deviceScaleFactor: 1, isMobile: w < 768, hasTouch: w < 768, acceptDownloads: true })
  await installMockSupabase(context, { db: db.tables, userId: db.userId, log, latency })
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
  return { context, page, log, errors, db }
}

async function main() {
  fs.mkdirSync(outDir, { recursive: true })
  const { server, port } = await serve(path.resolve(distDir))
  const base = `http://localhost:${port}`
  const browser = await chromium.launch()
  const results = []
  for (const state of STATES) {
    const [kind, url] = STATE_DEF[state]
    for (const vp of VIEWPORTS) {
      const { context, page, log, errors } = await openBook(browser, vp, kind)
      await page.goto(base + url)
      await page.waitForSelector('.s1a-book', { timeout: 15000 })
      await page.waitForTimeout(1200)
      const tag = `${vp[0]}x${vp[1]}`
      await page.screenshot({ path: path.join(outDir, `${state}-${tag}.png`) })
      if ([390, 1440].includes(vp[0])) await page.screenshot({ path: path.join(outDir, `${state}-${tag}-full.png`), fullPage: true })
      const m = await page.evaluate(() => ({
        scrollH: document.documentElement.scrollHeight,
        overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
        firstRowTop: Math.round(document.querySelector('.s1a-book-table tbody tr')?.getBoundingClientRect().top ?? -1),
        wrappedButtons: [...document.querySelectorAll('button')].filter(b => { const r = b.getBoundingClientRect(); const lh = parseFloat(getComputedStyle(b).lineHeight) || 20; return r.width > 0 && b.innerText.trim() && b.scrollHeight > lh * 1.9 && r.height > 44 }).map(b => b.innerText.trim()),
      }))
      results.push({ state, viewport: tag, requests: log.length, ...m, errors: [...errors] })
      await context.close()
    }
  }
  fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify({ today: TODAY, results }, null, 1))
  for (const r of results) console.log(`${r.state}\t${r.viewport}\treq=${r.requests}\th=${r.scrollH}\tox=${r.overflowX}\trow1=${r.firstRowTop}\twrap=${r.wrappedButtons.join('|')}\terr=${r.errors.length}${r.errors.length ? ' ' + r.errors[0].slice(0, 120) : ''}`)
  await browser.close(); server.close()
}
if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) main().catch(e => { console.error(e); process.exit(1) })
