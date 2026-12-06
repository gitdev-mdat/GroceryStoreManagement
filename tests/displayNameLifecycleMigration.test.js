import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { buildInvoiceLines } from '../src/lib/invoiceSave.js'

const atomic = await readFile(new URL('../supabase/migrations/20261128092000_invoice_atomic_save.sql', import.meta.url), 'utf8')
const lifecycle = await readFile(new URL('../supabase/migrations/20261206090000_product_display_name_lifecycle.sql', import.meta.url), 'utf8')
const rollback = await readFile(new URL('../supabase/rollback/product_display_name_lifecycle.sql', import.meta.url), 'utf8')

const CSTS_ID = '80eb92da-f90a-405b-b19c-fb69a8084bdb'
const MANUAL_ID = '69c56e52-eb47-4fef-8b95-3f56d625b099'
const USER = '11111111-1111-4111-8111-111111111111'
const CSTS_SOURCE = 'Bánh CSTS MELON 23.5g_12p_5y26'
const CSTS_NAME = 'Bánh Custas Orion vị dưa lưới 23,5g x 12 cái'

async function freshDb({ migrate = true } = {}) {
  const db = new PGlite()
  await db.exec(`
    create role authenticated; create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select '${USER}'::uuid $$;
    create table public.suppliers (id uuid primary key default gen_random_uuid(), tax_code text unique, company_name text);
    create table public.invoices (id uuid primary key default gen_random_uuid(), invoice_type varchar, serial_number text, invoice_number text,
      issue_date date, total_amount numeric, notes text, supplier_id uuid, image_url text, created_by uuid,
      created_at timestamptz default clock_timestamp(), updated_at timestamptz);
    create table public.products (id uuid primary key default gen_random_uuid(), product_name text not null, unit text not null,
      status text, first_seen_date date, group_key text, product_code text, display_name text,
      created_at timestamptz default now(), updated_at timestamptz);
    create table public.price_history (id uuid primary key default gen_random_uuid(), product_id uuid not null references public.products(id),
      invoice_id uuid references public.invoices(id), import_date date, unit_price_after_vat numeric, quantity numeric, row_type text,
      suggested_retail_price numeric, is_active_price boolean, created_at timestamptz default clock_timestamp());
    insert into public.products (id, product_name, unit, status, group_key, display_name) values
      ('${CSTS_ID}', '${CSTS_SOURCE}', 'Hộp', 'ACTIVE', 'Hàng hóa tổng hợp', null),
      ('${MANUAL_ID}', 'Bánh CUSTAS 12P', 'Hộp', 'ACTIVE', 'Hàng hóa tổng hợp', 'Custas 12 cái (chủ đặt)');
  `)
  await db.exec(atomic)
  if (migrate) {
    await db.exec(lifecycle)
    await db.exec(`update public.products set display_name_source = 'MANUAL' where id = '${MANUAL_ID}'`)
  }
  return db
}

const invoice = (number, over = {}) => ({ invoice_type: 'VAT', invoice_number: number, issue_date: '2026-12-06', total_amount: 100000, tax_code: '6400021446', company_name: 'CÔNG TY TNHH THỦY KHƯƠNG', ...over })
const save = async (db, inv, lines) => (await db.query('select public.save_invoice($1::jsonb, $2::jsonb, false) as r', [JSON.stringify(inv), JSON.stringify(lines)])).rows[0].r
const products = async db => (await db.query('select id, product_name, display_name, display_name_source, unit from public.products order by product_name')).rows
const itemCsts = (over = {}) => ({ item_name: CSTS_SOURCE, unit: 'Hộp', quantity: 8, unit_price_after_vat: 50798, row_type: 'MUA', display_name_candidate: CSTS_NAME, name_status: 'SUPPORTED', ...over })

test('scenario A/B/C/E: fill missing name once, keep it afterwards, never touch MANUAL', async () => {
  const db = await freshDb()
  try {
    let catalog = await products(db)
    // B: CSTS has no display name → filled with the validated candidate in the same transaction.
    const first = await save(db, invoice('19848'), buildInvoiceLines([itemCsts()], catalog).lines)
    assert.equal(first.status, 'SAVED')
    assert.equal(first.display_names_set, 1)
    let csts = (await products(db)).find(row => row.id === CSTS_ID)
    assert.deepEqual([csts.product_name, csts.display_name, csts.display_name_source], [CSTS_SOURCE, CSTS_NAME, 'AUTO'])

    // A: second invoice, different candidate → same UUID, name kept, new price recorded, no new product.
    catalog = await products(db)
    const second = await save(db, invoice('20001'), buildInvoiceLines([itemCsts({ unit_price_after_vat: 52000, display_name_candidate: 'Bánh Custas dưa lưới 23,5g x 12 cái' })], catalog).lines)
    assert.equal(second.products_created, 0)
    assert.equal(second.display_names_set, 0)
    csts = (await products(db)).find(row => row.id === CSTS_ID)
    assert.equal(csts.display_name, CSTS_NAME)
    const prices = (await db.query(`select unit_price_after_vat::int p, is_active_price a from public.price_history where product_id = '${CSTS_ID}' order by created_at`)).rows
    assert.deepEqual(prices.map(r => r.p), [50798, 52000])
    assert.equal(prices.filter(r => r.a).length, 1)

    // Even a stale client that sends a name for a named / MANUAL product cannot overwrite it.
    const forced = await save(db, invoice('20002'), [
      { product_id: CSTS_ID, display_name: 'Ghi đè', quantity: 1, unit_price_after_vat: 1000, row_type: 'MUA' },
      { product_id: MANUAL_ID, display_name: 'Ghi đè', quantity: 1, unit_price_after_vat: 1000, row_type: 'MUA' },
    ])
    assert.equal(forced.display_names_set, 0)
    const after = await products(db)
    assert.equal(after.find(r => r.id === CSTS_ID).display_name, CSTS_NAME)
    assert.equal(after.find(r => r.id === MANUAL_ID).display_name, 'Custas 12 cái (chủ đặt)')
    assert.equal(after.length, 2, 'no duplicate products created')
  } finally { await db.close() }
})

test('scenario A (new) + D: new product saved with name; ambiguous name saved without one', async () => {
  const db = await freshDb()
  try {
    const lines = buildInvoiceLines([
      { item_name: 'Bánh CSTS STRAW 23.5g_12P_5Y26', product_code: 'OR-STRAW', unit: 'Hộp', quantity: 4, unit_price_after_vat: 50798, row_type: 'MUA', display_name_candidate: 'Bánh Custas Orion vị dâu 23,5g x 12 cái', name_status: 'SUPPORTED' },
      { item_name: 'Bánh QX ZZ 10g_3y26', product_code: 'QX-ZZ', unit: 'Gói', quantity: 2, unit_price_after_vat: 5000, row_type: 'MUA', display_name_candidate: null, name_status: 'UNCERTAIN' },
    ], await products(db)).lines
    const result = await save(db, invoice('30001'), lines)
    assert.deepEqual([result.status, result.products_created, result.display_names_set], ['SAVED', 2, 1])
    const rows = await products(db)
    const straw = rows.find(r => r.product_name === 'Bánh CSTS STRAW 23.5g_12P_5Y26')
    assert.deepEqual([straw.display_name, straw.display_name_source], ['Bánh Custas Orion vị dâu 23,5g x 12 cái', 'AUTO'])
    const unclear = rows.find(r => r.product_name === 'Bánh QX ZZ 10g_3y26')
    assert.deepEqual([unclear.display_name, unclear.display_name_source], [null, null])
  } finally { await db.close() }
})

test('scenario G: a failing line rolls back the whole invoice, including new named products', async () => {
  const db = await freshDb()
  try {
    const lines = [
      { new_product_key: 'k1', new_product: { product_name: 'Hàng mới A', unit: 'Hộp', display_name: 'Hàng mới A dễ hiểu' }, quantity: 1, unit_price_after_vat: 1000, row_type: 'MUA' },
      { new_product_key: 'k2', new_product: { product_name: '', unit: 'Hộp' }, quantity: 1, unit_price_after_vat: 1000, row_type: 'MUA' },
    ]
    await assert.rejects(save(db, invoice('40001'), lines), /INVALID_NEW_PRODUCT/)
    assert.equal((await products(db)).length, 2, 'no orphan product')
    assert.equal((await db.query('select count(*)::int n from public.invoices')).rows[0].n, 0)
    // Duplicate detection is unchanged.
    await save(db, invoice('40002'), [{ product_id: CSTS_ID, quantity: 1, unit_price_after_vat: 1000, row_type: 'MUA' }])
    assert.equal((await save(db, invoice('40002'), [])).status, 'DUPLICATE')
  } finally { await db.close() }
})

test('old database (before the migration) still saves invoices sent by the new app', async () => {
  const db = await freshDb({ migrate: false })
  try {
    const lines = buildInvoiceLines([itemCsts()], (await db.query('select * from public.products')).rows).lines
    assert.equal(lines[0].display_name, CSTS_NAME)
    const result = await save(db, invoice('50001'), lines)
    assert.equal(result.status, 'SAVED')
    assert.equal((await db.query(`select display_name from public.products where id = '${CSTS_ID}'`)).rows[0].display_name, null)
  } finally { await db.close() }
})

test('migration is re-runnable and the rollback restores the previous function', async () => {
  const db = await freshDb()
  try {
    await db.exec(lifecycle)
    await db.exec(rollback)
    const cols = (await db.query(`select column_name from information_schema.columns where table_name = 'products' and column_name = 'display_name_source'`)).rows
    assert.equal(cols.length, 0)
    const result = await save(db, invoice('60001'), [{ product_id: CSTS_ID, display_name: 'X', quantity: 1, unit_price_after_vat: 1000, row_type: 'MUA' }])
    assert.equal(result.status, 'SAVED')
    assert.equal('display_names_set' in result, false)
  } finally { await db.close() }
})
