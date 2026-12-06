import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { buildApplySql, buildManifest, buildRollbackSql } from '../scripts/build-name-cleanup-manifest.mjs'
import { assessProductName, NAME_QUALITY } from '../src/lib/productNameQuality.js'
import { INVOICE_OCR_PROMPT, INVOICE_OCR_SCHEMA } from '../supabase/functions/_shared/invoiceOcrPrompt.js'

// Read-only snapshot of production products (2026-12-06): ids, names, units.
const catalog = JSON.parse(await readFile(new URL('./fixtures/name-normalization/catalog-2026-12-06.json', import.meta.url), 'utf8'))

test('CSTS MELON regression: product, proposal and evidence', () => {
  const rows = buildManifest(catalog)
  const csts = rows.find(row => row.product_id === '80eb92da-f90a-405b-b19c-fb69a8084bdb')
  assert.equal(csts.original_product_name, 'Bánh CSTS MELON 23.5g_12p_5y26')
  assert.equal(csts.current_display_name, null)
  assert.equal(csts.proposed_display_name, 'Bánh Custas Orion vị dưa lưới 23,5g x 12 cái')
  assert.equal(csts.review_status, 'READY')
  assert.ok(csts.sources.some(url => url.includes('orion.vn')))
  assert.doesNotMatch(csts.proposed_display_name, /5y26/i)
})

test('every READY proposal is itself clean and the SQL only writes display_name with guards', () => {
  const rows = buildManifest(catalog)
  for (const row of rows.filter(r => r.review_status === 'READY')) {
    assert.notEqual(assessProductName(row.proposed_display_name).status, NAME_QUALITY.NEEDS_REVIEW, row.proposed_display_name)
  }
  const apply = buildApplySql(rows)
  const setClauses = [...apply.matchAll(/SET ([\s\S]*?)\n WHERE/g)].map(match => match[1])
  assert.ok(setClauses.length > 0)
  for (const clause of setClauses) assert.match(clause, /^display_name = '.*', display_name_source = 'CATALOG'$/)
  assert.doesNotMatch(apply, /DELETE|INSERT|price_history|invoices/i)
  assert.match(apply, /display_name_source IS DISTINCT FROM 'MANUAL'/)
  const rollback = buildRollbackSql(rows)
  assert.equal((apply.match(/UPDATE/g) || []).length, (rollback.match(/UPDATE/g) || []).length)
})

test('OCR schema keeps item_name and adds a separate, optional display-name candidate', () => {
  const item = INVOICE_OCR_SCHEMA.properties.products.items.properties
  assert.ok(item.item_name && item.display_name_candidate && item.name_status)
  assert.equal(item.display_name_candidate.nullable, true)
  assert.match(INVOICE_OCR_PROMPT, /Extract item_name exactly as printed/)
  assert.match(INVOICE_OCR_PROMPT, /never changes item_name/)
})

test('dry run: apply.sql on a copy of the catalog updates exactly the READY rows; rollback restores them', async () => {
  const { PGlite } = await import('@electric-sql/pglite')
  const lifecycle = await readFile(new URL('../supabase/migrations/20261206090000_product_display_name_lifecycle.sql', import.meta.url), 'utf8')
  const db = new PGlite()
  try {
    await db.exec(`create role authenticated; create schema auth; create function auth.uid() returns uuid language sql as $$ select null::uuid $$;
      create table public.suppliers (id uuid primary key default gen_random_uuid(), tax_code text unique, company_name text);
      create table public.invoices (id uuid primary key default gen_random_uuid(), invoice_type varchar, serial_number text, invoice_number text, issue_date date, total_amount numeric, notes text, supplier_id uuid, image_url text, created_by uuid, created_at timestamptz default now());
      create table public.products (id uuid primary key, product_name text not null, unit text not null, status text, first_seen_date date, group_key text, product_code text, display_name text);
      create table public.price_history (id uuid primary key default gen_random_uuid(), product_id uuid, invoice_id uuid, import_date date, unit_price_after_vat numeric, quantity numeric, row_type text, suggested_retail_price numeric, is_active_price boolean, created_at timestamptz default now());`)
    for (const p of catalog) await db.query('insert into public.products values ($1,$2,$3,$4,null,$5,$6,$7)', [p.id, p.n, p.u, p.s, p.g, p.c, p.d])
    await db.exec(await readFile(new URL('../supabase/migrations/20261128092000_invoice_atomic_save.sql', import.meta.url), 'utf8'))
    await db.exec(lifecycle)
    const snapshot = async () => (await db.query('select id, product_name, display_name, unit, product_code from public.products order by id')).rows
    const before = await snapshot()
    const rows = buildManifest(catalog)
    await db.exec(buildApplySql(rows))
    const applied = await snapshot()
    const changed = applied.filter((row, i) => row.display_name !== before[i].display_name)
    assert.equal(changed.length, rows.filter(r => r.review_status === 'READY').length)
    assert.ok(applied.every((row, i) => row.product_name === before[i].product_name && row.unit === before[i].unit && row.product_code === before[i].product_code))
    assert.equal(applied.find(r => r.id === '80eb92da-f90a-405b-b19c-fb69a8084bdb').display_name, 'Bánh Custas Orion vị dưa lưới 23,5g x 12 cái')
    await db.exec(buildRollbackSql(rows))
    assert.deepEqual(await snapshot(), before)
  } finally { await db.close() }
})
