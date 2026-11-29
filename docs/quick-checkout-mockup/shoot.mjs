import { chromium } from 'playwright'
const out = process.argv[2] || 'quick-checkout-shots'
import { mkdirSync } from 'node:fs'; mkdirSync(out, { recursive: true })
const url = new URL('./index.html', import.meta.url).href
const browser = await chromium.launch()
const sizes = [[360,640],[375,667],[390,844],[430,932],[768,1024],[1440,900]]
const res = []
async function shot(w,h,state,name,full=false){
  const ctx = await browser.newContext({ viewport:{width:w,height:h}, deviceScaleFactor:2 })
  const p = await ctx.newPage(); await p.goto(url+'?s='+state)
  const m = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, sh: document.documentElement.scrollHeight, rows: document.querySelectorAll('.row').length,
    visibleRows: [...document.querySelectorAll('.row')].filter(r => { const b=r.getBoundingClientRect(); const bar=document.querySelector('.bar')?.getBoundingClientRect(); return b.bottom <= (bar && innerWidth<1024 ? bar.top : innerHeight) }).length }))
  res.push({w,h,state,...m, hscroll: m.sw > w})
  await p.screenshot({ path:`${out}/${name}.png`, fullPage: full }); await ctx.close()
}
for (const [w,h] of sizes) await shot(w,h,'scan',`quet-${w}x${h}`)
for (const st of ['empty','price','line','ai','unknown','denied','offline','done','collapsed']) await shot(390,844,st,`${st}-390x844`)
await shot(360,640,'price','price-360x640'); await shot(1440,900,'ai','ai-1440x900')
console.table(res)
await browser.close()
