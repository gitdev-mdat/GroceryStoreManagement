// Usage: REPORT_SNAPSHOT_DIR=… node tests/visual/checkReport.mjs <distDir> <outDir>
// Interaction checks for the redesigned /bao-cao against the in-browser mock
// Supabase (real snapshot or dense synthetic revenue, see reportData.mjs).
// Writes <outDir>/checks.json and screenshots of each state.
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { serve, openContext, settle, metrics } from './shootReport.mjs'

const { chromium } = createRequire(import.meta.url)('playwright')
const [distDir, outDir] = process.argv.slice(2)
const checks = []
const ok = (name, pass, detail = '') => { checks.push({ name, pass: Boolean(pass), detail }); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`) }

async function main() {
  fs.mkdirSync(outDir, { recursive: true })
  const { server, port } = await serve(path.resolve(distDir))
  const base = `http://localhost:${port}`
  const browser = await chromium.launch()
  const shot = (page, name) => page.screenshot({ path: path.join(outDir, `${name}.png`) })
  const label = (page) => page.locator('[aria-haspopup="dialog"]').innerText()
  const readout = (page) => page.locator('[aria-live="polite"]').innerText()

  for (const vp of [[390, 844], [1440, 900]]) {
    const tag = `${vp[0]}`
    // ── Navigation, picker, metrics, tooltips (dense data) ──────────────────
    {
      const { context, page, log, errors } = await openContext(browser, vp, { kind: 'dense' })
      await page.goto(`${base}/bao-cao`); await settle(page, log)
      const REPORT_TABLES = ['/rest/v1/sales_tickets', '/rest/v1/invoices', '/rest/v1/revenue_day_marks']
      const first = log.filter(e => REPORT_TABLES.includes(e.path)).length
      ok(`[${tag}] mở trang: 3 request báo cáo (doanh thu, HĐ VAT, ngày nghỉ)`, first === 3, `${first} request`)
      ok(`[${tag}] kỳ mặc định là tháng này`, (await label(page)).includes('Tháng 11/2026'), await label(page))
      // 12 months back across the year boundary.
      let before = log.length
      const t0 = Date.now()
      for (let i = 0; i < 12; i += 1) await page.getByRole('button', { name: 'Tháng trước' }).click()
      await settle(page, log)
      ok(`[${tag}] lùi 12 tháng qua ranh giới năm`, (await label(page)).includes('Tháng 11/2025'), `${await label(page)}; ${log.length - before} request cho 12 lần bấm; ${Date.now() - t0} ms`)
      ok(`[${tag}] chỉ đọc thêm 1 lần (năm 2025) khi lùi 12 tháng`, log.length - before === 3, `${log.length - before} request`)
      await shot(page, `thang-11-2025-${tag}`)
      await page.getByRole('button', { name: 'Tháng này' }).click(); await settle(page, log)
      ok(`[${tag}] nút "Tháng này" quay về kỳ hiện tại`, (await label(page)).includes('Tháng 11/2026'))
      ok(`[${tag}] không cho sang tháng sau tháng hiện tại`, await page.getByRole('button', { name: 'Tháng sau' }).isDisabled())
      // Picker.
      await page.locator('[aria-haspopup="dialog"]').click()
      await shot(page, `chon-thang-${tag}`)
      ok(`[${tag}] bộ chọn tháng khóa tháng tương lai`, await page.getByRole('dialog').getByRole('button', { name: 'T12' }).isDisabled())
      before = log.length
      await page.getByRole('dialog').getByRole('button', { name: 'T7', exact: true }).click(); await settle(page, log)
      ok(`[${tag}] chọn T7 → Tháng 7/2026, không request mới`, (await label(page)).includes('Tháng 7/2026') && log.length === before, `${log.length - before} request`)
      // Metric switch.
      await page.getByRole('button', { name: /HĐ VAT đầu vào|Hóa đơn VAT đầu vào/ }).click()
      const title = await page.locator('section h2').first().innerText()
      ok(`[${tag}] chạm thẻ VAT → biểu đồ hóa đơn VAT`, title.startsWith('Hóa đơn VAT'), title)
      const link = await page.locator('section a').first().getAttribute('href')
      ok(`[${tag}] liên kết hóa đơn đúng tháng`, link === '/nhat-ky-hoa-don?type=VAT&month=2026-07', link)
      // Tooltip by keyboard.
      await page.mouse.move(0, vp[1] - 1)
      await page.locator('[role="group"][tabindex="0"]').focus()
      await page.keyboard.press('Escape')
      await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight')
      ok(`[${tag}] phím mũi tên chọn từng ngày`, (await readout(page)).includes('02/07'), (await readout(page)).replace(/\n/g, ' | '))
      await shot(page, `vat-thang-7-chon-ngay-${tag}`)
      await page.getByRole('button', { name: 'Doanh thu' }).first().click()
      // Tap a bar (8th slot).
      const box = await page.locator('[role="group"][tabindex="0"] svg').boundingBox()
      await page.mouse.click(box.x + 30 + ((box.width - 34) / 31) * 7.5, box.y + box.height / 2)
      const r8 = await readout(page)
      ok(`[${tag}] chạm cột → hiện ngày và số tiền`, r8.includes('08/07') && /đ/.test(r8), r8.replace(/\n/g, ' | '))
      await shot(page, `doanh-thu-chon-cot-${tag}`)
      await page.getByRole('button', { name: 'Xem ngày' }).click(); await settle(page, log)
      ok(`[${tag}] "Xem ngày" mở đúng ngày`, (await label(page)).includes('08/07'), await label(page))
      // Year drill-down.
      await page.getByRole('button', { name: 'Năm', exact: true }).click(); await settle(page, log)
      await shot(page, `nam-${tag}`)
      const ybox = await page.locator('[role="group"][tabindex="0"] svg').boundingBox()
      await page.mouse.click(ybox.x + 30 + ((ybox.width - 34) / 12) * 1.5, ybox.y + ybox.height / 2)
      const r2 = await readout(page)
      ok(`[${tag}] năm: chạm cột tháng 2 → số tháng, ngày đã ghi, lũy kế`, r2.includes('Tháng 2/2026') && r2.includes('lũy kế') && r2.includes('ghi 25/26 ngày'), r2.replace(/\n/g, ' | '))
      await shot(page, `nam-chon-thang-2-${tag}`)
      await page.getByRole('button', { name: 'Xem tháng' }).click(); await settle(page, log)
      ok(`[${tag}] "Xem tháng" mở Tháng 2/2026`, (await label(page)).includes('Tháng 2/2026'))
      await shot(page, `thang-2-2026-${tag}`)
      // Refresh.
      before = log.length
      await page.getByRole('button', { name: 'Tải lại số liệu' }).click(); await settle(page, log)
      ok(`[${tag}] làm mới đọc lại đúng 3 request`, log.length - before === 3, `${log.length - before}`)
      // Back/reload keeps the view.
      await page.reload(); await settle(page, log)
      ok(`[${tag}] tải lại trang giữ kỳ đang xem`, (await label(page)).includes('Tháng 2/2026'))
      // Notes open.
      await page.getByText('Không phải lợi nhuận · Cách tính').click()
      await shot(page, `cach-tinh-${tag}`)
      // Bottom navigation overlap and horizontal overflow.
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
      const overlap = await page.evaluate(() => {
        const nav = [...document.querySelectorAll('nav')].find(n => getComputedStyle(n).position === 'fixed' && n.getBoundingClientRect().bottom >= window.innerHeight - 1)
        const last = document.querySelector('details ul')
        if (!nav || !last) return { nav: !!nav, overlap: false }
        return { nav: true, overlap: last.getBoundingClientRect().bottom > nav.getBoundingClientRect().top + 1 }
      })
      ok(`[${tag}] không bị thanh điều hướng dưới che`, !overlap.overlap, JSON.stringify(overlap))
      ok(`[${tag}] không tràn ngang`, !(await metrics(page)).overflowX)
      // Links.
      await page.locator('section a').first().click(); await settle(page, log)
      ok(`[${tag}] liên kết sổ S1a mở đúng trang`, page.url().includes('/s1a?view=ledger&month=2026-02'), page.url())
      await page.goBack(); await settle(page, log)
      await page.getByRole('button', { name: /HĐ VAT đầu vào|Hóa đơn VAT đầu vào/ }).click()
      await page.locator('section a').first().click(); await settle(page, log)
      const hist = await page.locator('body').innerText()
      ok(`[${tag}] liên kết hóa đơn mở Hóa đơn đã nhập tháng 2`, page.url().includes('/nhat-ky-hoa-don?type=VAT&month=2026-02') && hist.includes('Tháng 02/2026'), page.url())
      ok(`[${tag}] không lỗi console`, errors.length === 0, errors.slice(0, 2).join(' | '))
      await context.close()
    }
  }

  // ── Real snapshot: sparse revenue, empty months, comparison semantics ─────
  {
    const { context, page, log, errors } = await openContext(browser, [390, 844], { kind: 'real' })
    await page.goto(`${base}/bao-cao`); await settle(page, log)
    const text = await page.locator('main').innerText().catch(() => page.locator('body').innerText())
    ok('[thật] tháng 11: doanh thu "Chưa ghi", không hiện 0 đ', text.includes('Chưa ghi') && !/Doanh thu\s*\n\s*0 đ/.test(text))
    ok('[thật] HĐ VAT so cùng kỳ 1–29/10 (−98%)', text.includes('−98%') && text.includes('1–29/10'), text.match(/.*so với.*/g)?.join(' | '))
    await shot(page, 'that-thang-11-390')
    await page.goto(`${base}/bao-cao?ngay=2026-07-14`); await settle(page, log)
    const jul = await page.locator('body').innerText()
    ok('[thật] tháng 7: 2 ngày đã ghi, 2.421.412 đ, không tính % (thiếu ngày)', jul.includes('2.421.412 đ') && jul.includes('Đã ghi 2/31 ngày') && !/Doanh thu[\s\S]{0,60}%/.test(jul.split('HĐ VAT')[0]), jul.split('\n').slice(0, 14).join(' | '))
    await shot(page, 'that-thang-7-390')
    await page.goto(`${base}/bao-cao?ngay=2025-06-15`); await settle(page, log)
    await shot(page, 'that-thang-6-2025-trong-390')
    const empty = await page.locator('body').innerText()
    ok('[thật] kỳ trống: không lỗi, hiện "Chưa ghi" và 0 hóa đơn', empty.includes('Chưa ghi') && empty.includes('0 hóa đơn'))
    await page.goto(`${base}/bao-cao?xem=nam`); await settle(page, log)
    await shot(page, 'that-nam-2026-390')
    const yr = await page.locator('body').innerText()
    ok('[thật] năm 2026: VAT 691.345.231 đ khớp DB (SUM 2026)', yr.includes('691,3 tr') || yr.includes('691.345.231'), '')
    ok('[thật] không lỗi console', errors.length === 0, errors.slice(0, 2).join(' | '))
    await context.close()
  }

  // ── Thuế năm → Báo cáo năm (old cache-key collision crashed the page) ─────
  {
    const { context, page, log, errors } = await openContext(browser, [390, 844], { kind: 'dense' })
    await page.goto(`${base}/thue-nam`); await settle(page, log)
    await page.evaluate(() => { history.pushState({}, '', '/bao-cao?xem=nam'); dispatchEvent(new PopStateEvent('popstate')) }); await settle(page, log)
    const t = await page.locator('body').innerText()
    ok('Thuế năm rồi Báo cáo năm: không trắng trang', t.includes('Doanh thu theo tháng') && errors.length === 0, errors[0] || '')
    await shot(page, 'thue-nam-roi-bao-cao-nam-390')
    await context.close()
  }

  // ── Loading state and network failure ─────────────────────────────────────
  {
    const { context, page, log } = await openContext(browser, [390, 844], { kind: 'dense', latency: () => 1500 })
    await page.goto(`${base}/bao-cao`)
    await page.waitForTimeout(2200)
    await shot(page, 'dang-tai-390')
    ok('đang tải: hiện khung chờ', await page.locator('[aria-label="Đang tải số liệu"]').count() === 1)
    await settle(page, log)
    await context.close()
  }
  {
    let failing = true
    const { context, page, log, errors } = await openContext(browser, [390, 844], { kind: 'dense', fail: (e) => failing && e.path.startsWith('/rest/v1/') && e.path !== '/rest/v1/profiles' })
    await page.goto(`${base}/bao-cao`)
    // supabase-js retries a failed GET 3 times (1 s + 2 s + 4 s) before giving up.
    await page.getByRole('alert').waitFor({ timeout: 20000 }).catch(() => {})
    await shot(page, 'loi-mang-390')
    ok('mất mạng lần đầu: báo lỗi + nút Thử lại', await page.getByRole('alert').count() === 1)
    failing = false
    await page.getByRole('button', { name: 'Thử lại' }).click(); await settle(page, log)
    ok('Thử lại khi có mạng: hiện số liệu', (await page.locator('body').innerText()).includes('Doanh thu theo ngày'))
    failing = true
    await page.getByRole('button', { name: 'Tải lại số liệu' }).click()
    await page.getByText('Không tải lại được').waitFor({ timeout: 20000 }).catch(() => {})
    const t = await page.locator('body').innerText()
    ok('mất mạng khi làm mới: giữ số cũ + báo nhẹ', t.includes('Doanh thu theo ngày') && t.includes('Không tải lại được'))
    await shot(page, 'loi-mang-khi-lam-moi-390')
    const crash = errors.filter(e => /TypeError|ReferenceError/.test(e) && !/Failed to fetch/.test(e))
    ok('lỗi mạng không làm văng lỗi JS (chỉ có log "Failed to fetch" sẵn có của app)', crash.length === 0, crash[0] || '')
    await context.close()
  }

  fs.writeFileSync(path.join(outDir, 'checks.json'), JSON.stringify(checks, null, 1))
  const failed = checks.filter(c => !c.pass).length
  console.log(`\n${checks.length - failed}/${checks.length} đạt`)
  await browser.close(); server.close()
}
main().catch(e => { console.error(e); process.exit(1) })
