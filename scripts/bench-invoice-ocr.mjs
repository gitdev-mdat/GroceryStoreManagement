#!/usr/bin/env node
// OCR latency / token benchmark: current prompt (origin/main) vs the prompt
// with display-name candidates. Same model, same images, alternating order.
//
//   GEMINI_API_KEY=... node scripts/bench-invoice-ocr.mjs <runs> <invoice1.jpg> [invoice2.jpg ...]
//
// Prints per-call latency, prompt/output/thinking tokens and whether every
// numeric field (quantity, prices, total) is identical between the two
// prompts, so name normalization can be shown not to change OCR numbers.
// Costs: Gemini 2.5 Flash paid tier, $0.30 / 1M input, $2.50 / 1M output
// (ai.google.dev/pricing, read 2026-12-06).
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { INVOICE_OCR_MODEL, INVOICE_OCR_PROMPT, INVOICE_OCR_SCHEMA } from '../supabase/functions/_shared/invoiceOcrPrompt.js'

const key = process.env.GEMINI_API_KEY
const [runsArg, ...images] = process.argv.slice(2)
if (!key || !images.length) { console.error('Usage: GEMINI_API_KEY=... node scripts/bench-invoice-ocr.mjs <runs> <img...>'); process.exit(1) }

const tmp = `/tmp/oldPrompt-${process.pid}.mjs`
fs.writeFileSync(tmp, execFileSync('git', ['show', 'origin/main:supabase/functions/_shared/invoiceOcrPrompt.js']))
const old = await import(tmp)
const variants = { before: [old.INVOICE_OCR_PROMPT, old.INVOICE_OCR_SCHEMA], after: [INVOICE_OCR_PROMPT, INVOICE_OCR_SCHEMA] }

async function call(prompt, schema, image) {
  const t0 = performance.now()
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${INVOICE_OCR_MODEL}:generateContent`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }, { inlineData: { data: image, mimeType: 'image/jpeg' } }] }],
      generationConfig: { responseMimeType: 'application/json', responseSchema: schema, temperature: 0.1 } }),
  })
  const ms = performance.now() - t0
  const body = await res.json()
  const text = body?.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || ''
  let data = null
  try { data = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)) } catch { /* reported below */ }
  const u = body.usageMetadata || {}
  return { status: res.status, ms, data, input: u.promptTokenCount || 0, output: u.candidatesTokenCount || 0, thinking: u.thoughtsTokenCount || 0 }
}

const numbers = d => JSON.stringify([(d?.products || []).map(p => [p.item_name, p.quantity, p.unit_price_after_vat]), d?.summary?.total_amount])
const rows = []
for (const file of images) {
  const image = fs.readFileSync(file).toString('base64')
  for (let i = 0; i < Number(runsArg || 3); i += 1) {
    for (const name of i % 2 ? ['after', 'before'] : ['before', 'after']) {
      const r = await call(...variants[name], image)
      rows.push({ file, name, ...r })
      console.log(`${file} ${name} ${r.status} ${Math.round(r.ms)}ms in=${r.input} out=${r.output} think=${r.thinking} lines=${r.data?.products?.length ?? '-'}`)
    }
  }
}
const stats = name => {
  const list = rows.filter(r => r.name === name && r.status === 200)
  const ms = list.map(r => r.ms).sort((a, b) => a - b)
  const avg = k => list.reduce((s, r) => s + r[k], 0) / (list.length || 1)
  const usd = (avg('input') * 0.30 + (avg('output') + avg('thinking')) * 2.50) / 1e6
  return { calls: list.length, p50_ms: Math.round(ms[Math.floor(ms.length / 2)] || 0), avg_ms: Math.round(avg('ms')), input: Math.round(avg('input')), output: Math.round(avg('output')), thinking: Math.round(avg('thinking')), usd_per_invoice: +usd.toFixed(5) }
}
const after = rows.filter(r => r.name === 'after' && r.data)
const supported = after.flatMap(r => r.data.products || []).filter(p => p.name_status === 'SUPPORTED' && p.display_name_candidate)
const same = images.map(file => {
  const a = rows.find(r => r.file === file && r.name === 'before' && r.data); const b = rows.find(r => r.file === file && r.name === 'after' && r.data)
  return a && b && numbers(a.data) === numbers(b.data)
})
console.log(JSON.stringify({ before: stats('before'), after: stats('after'), supported_rate: +(supported.length / (after.flatMap(r => r.data.products || []).length || 1)).toFixed(2), numeric_fields_identical: same }, null, 2))
for (const p of supported.slice(0, 40)) console.log(`  ${p.item_name}  →  ${p.display_name_candidate}`)
