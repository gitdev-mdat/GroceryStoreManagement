import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { groupRegistryValuesSql } from '../scripts/build-quick-checkout-group-registry.mjs'

const core = await readFile(new URL('../supabase/migrations/20261129063016_quick_checkout_core.sql', import.meta.url), 'utf8')
const fixes = await readFile(new URL('../supabase/migrations/20261129100000_quick_checkout_release_fixes.sql', import.meta.url), 'utf8')
const unitFold = await readFile(new URL('../supabase/migrations/20261129110000_quick_checkout_unit_fold.sql', import.meta.url), 'utf8')
const retire = await readFile(new URL('../supabase/migrations/20261129120000_retire_quick_checkout_writes.sql', import.meta.url), 'utf8')
const rollback = await readFile(new URL('../supabase/rollback/quick_checkout_core.sql', import.meta.url), 'utf8')

// Two members of the first verified group (same physical can, two supplier names).
const A = '3898fee2-cc97-409e-83b7-a564f4da80dd'
const B = 'fcf12840-89e0-409e-8f5c-b58072463501'
const OTHER = '22222222-2222-4222-8222-222222222222'
const STAFF = '11111111-1111-4111-8111-111111111111'
const ADMIN = '99999999-9999-4999-8999-999999999999'
const H1 = '55555555-5555-4555-8555-555555555555'

test('group registry in the migration matches src/data/verifiedProductGroups.js', () => {
  assert.ok(fixes.includes(groupRegistryValuesSql()), 'regenerate with node scripts/build-quick-checkout-group-registry.mjs')
})

test('release fixes: group validation, non-blocking cost change, operator selling prices, rollback', async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      create role authenticated; create role anon; create schema auth;
      create table auth.users (id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      create table public.profiles (id uuid primary key, role text, is_active boolean);
      create table public.products (id uuid primary key, product_name text not null, product_code text, unit text not null, status text not null);
      create table public.price_history (
        id uuid primary key, product_id uuid not null, import_date date not null,
        unit_price_after_vat numeric, suggested_retail_price numeric,
        is_active_price boolean not null, row_type text, created_at timestamptz not null);
      insert into auth.users values ('${STAFF}'), ('${ADMIN}');
      insert into public.profiles values ('${STAFF}', 'STAFF', true), ('${ADMIN}', 'ADMIN', true);
      insert into public.products values
        ('${A}', 'Bia Heineken Silver 250ml', null, 'Lon', 'ACTIVE'),
        ('${B}', 'BIA HEINEKEN SILVER 250X24C', null, 'Lon', 'ACTIVE'),
        ('${OTHER}', 'Nước ngọt mẫu', null, 'Lon', 'ACTIVE');
      insert into public.price_history values ('${H1}', '${B}', current_date - 1, 14000, 99000, true, 'MUA', now());
    `)
    await db.exec(core)
    await db.exec(fixes)

    const registry = await db.query('select product_id, group_key from public.quick_checkout_product_groups order by product_id')
    assert.deepEqual(registry.rows.map(row => [row.product_id, row.group_key]), [[A, A], [B, A]], 'only rows for existing products are seeded')

    await db.exec(`set role authenticated; set request.jwt.claim.sub = '${STAFF}';`)
    const line = {
      product_id: A, product_ids_snapshot: [A, B], display_name_snapshot: 'Bia Heineken Silver 250ml',
      quantity: 2, unit_price_vnd: 16000, purchase_source_product_id: B, purchase_source_history_id: H1,
    }
    const ok = await db.query('select public.complete_quick_checkout_order($1, $2::jsonb) as r',
      ['a0000000-0000-4000-8000-000000000001', JSON.stringify([line])])
    assert.equal(ok.rows[0].r.status, 'completed')
    assert.deepEqual(ok.rows[0].r.cost_changed_product_ids, [])

    await assert.rejects(
      db.query('select public.complete_quick_checkout_order($1, $2::jsonb)', ['a0000000-0000-4000-8000-000000000002',
        JSON.stringify([{ ...line, product_ids_snapshot: [A, OTHER], purchase_source_product_id: null, purchase_source_history_id: null }])]),
      /CHECKOUT_PRODUCT_GROUP_NOT_VERIFIED/, 'unrelated UUIDs cannot be passed off as one group')

    // A purchase invoice saved during the sale: the order still completes at the agreed price.
    await db.exec(`reset role; insert into public.price_history values ('66666666-6666-4666-8666-666666666666', '${A}', current_date, 15000, null, true, 'MUA', now()); set role authenticated;`)
    const moved = await db.query('select public.complete_quick_checkout_order($1, $2::jsonb) as r',
      ['a0000000-0000-4000-8000-000000000003', JSON.stringify([line])])
    assert.equal(moved.rows[0].r.status, 'completed')
    assert.deepEqual(moved.rows[0].r.cost_changed_product_ids, [A])
    const snap = await db.query("select unit_price_vnd, purchase_price_snapshot_vnd, minimum_price_snapshot_vnd, below_minimum from public.quick_checkout_order_items i join public.quick_checkout_orders o on o.id = i.order_id where o.idempotency_key = 'a0000000-0000-4000-8000-000000000003'")
    assert.equal(Number(snap.rows[0].unit_price_vnd), 16000)
    assert.equal(Number(snap.rows[0].purchase_price_snapshot_vnd), 15000)
    assert.equal(Number(snap.rows[0].minimum_price_snapshot_vnd), 16000)
    assert.equal(snap.rows[0].below_minimum, false)

    // Selling prices: keyed on the group, history kept, unchanged is a no-op.
    const first = await db.query('select public.set_quick_checkout_selling_price($1, $2) as r', [B, 17000])
    assert.equal(first.rows[0].r.status, 'created')
    assert.equal(first.rows[0].r.price_key, A)
    const same = await db.query('select public.set_quick_checkout_selling_price($1, $2) as r', [A, 17000])
    assert.equal(same.rows[0].r.status, 'unchanged')
    const updated = await db.query('select public.set_quick_checkout_selling_price($1, $2) as r', [A, 18000])
    assert.equal(updated.rows[0].r.status, 'updated')
    assert.equal(Number(updated.rows[0].r.old_price_vnd), 17000)
    const events = await db.query('select old_price_vnd, new_price_vnd from public.quick_checkout_selling_price_events order by created_at, new_price_vnd')
    assert.deepEqual(events.rows.map(row => [row.old_price_vnd == null ? null : Number(row.old_price_vnd), Number(row.new_price_vnd)]), [[null, 17000], [17000, 18000]])
    await assert.rejects(db.query('select public.set_quick_checkout_selling_price($1, $2)', [A, 0]), /INVALID_SELLING_PRICE/)
    await assert.rejects(
      db.query('insert into public.quick_checkout_selling_prices values ($1, $1, $2, 1, $3)', [OTHER, 'Lon', STAFF]),
      /permission denied|row-level security/i, 'no direct writes')
    await db.exec("reset role; update public.profiles set is_active = false where id = '" + STAFF + "'; set role authenticated;")
    await assert.rejects(db.query('select public.set_quick_checkout_selling_price($1, $2)', [A, 19000]), /CHECKOUT_ROLE_REQUIRED/)

    // Nothing outside the Quick Checkout tables was touched.
    await db.exec('reset role')
    assert.equal((await db.query('select count(*)::int c from public.price_history')).rows[0].c, 2)
    assert.equal((await db.query("select suggested_retail_price from public.price_history where id = '" + H1 + "'")).rows[0].suggested_retail_price, '99000')

    await db.exec('reset request.jwt.claim.sub;')
    await db.exec(rollback)
    await db.exec("update public.profiles set is_active = true where id = '" + STAFF + "'; set role authenticated; set request.jwt.claim.sub = '" + STAFF + "';")
    await assert.rejects(db.query('select public.set_quick_checkout_selling_price($1, $2)', [A, 19000]), /permission denied/i)
    await db.exec('reset role')
    assert.equal((await db.query('select count(*)::int c from public.quick_checkout_selling_prices')).rows[0].c, 1, 'rollback keeps data')
    assert.equal((await db.query('select count(*)::int c from public.quick_checkout_orders')).rows[0].c, 2)
  } finally {
    await db.close()
  }
})

test('unit fold: "Cái" and "CAI" in one verified group complete; a real unit mismatch is still refused', async () => {
  const K1 = '19935e23-a55f-42b4-b2d1-28405d2b578c'
  const K2 = '31caf15f-7368-4d54-b8b1-6a6c73365b32'
  const K3 = 'e6ed61fb-77dd-494c-9baf-8258b1c8fe38'
  const db = new PGlite()
  try {
    await db.exec(`
      create role authenticated; create role anon; create schema auth;
      create table auth.users (id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      create table public.profiles (id uuid primary key, role text, is_active boolean);
      create table public.products (id uuid primary key, product_name text not null, product_code text, unit text not null, status text not null);
      create table public.price_history (
        id uuid primary key, product_id uuid not null, import_date date not null,
        unit_price_after_vat numeric, suggested_retail_price numeric,
        is_active_price boolean not null, row_type text, created_at timestamptz not null);
      insert into auth.users values ('${STAFF}');
      insert into public.profiles values ('${STAFF}', 'STAFF', true);
      insert into public.products values
        ('${K1}', 'KINH đô bánh bông LAN BO NHO 38GR X 120G', null, 'CAI', 'ACTIVE'),
        ('${K2}', 'KD BBL bo nho 38GR x 120G', null, 'Cái', 'ACTIVE'),
        ('${K3}', 'KINH đô bánh bông LAN bơ NHO 38GR X 120G', null, 'Cái', 'ACTIVE'),
        ('${A}', 'Bia Heineken Silver 250ml', null, 'Lon', 'ACTIVE'),
        ('${B}', 'BIA HEINEKEN SILVER 250X24C', null, 'Thùng', 'ACTIVE');
    `)
    await db.exec(core)
    await db.exec(fixes)
    await db.exec(unitFold)

    const keys = await db.query("select public.quick_checkout_unit_key('Cái') a, public.quick_checkout_unit_key(' CAI ') b, public.quick_checkout_unit_key('Thùng') c, public.quick_checkout_unit_key('Hộp  giấy') d")
    assert.deepEqual(keys.rows[0], { a: 'cai', b: 'cai', c: 'thung', d: 'hop giay' })

    await db.exec(`set role authenticated; set request.jwt.claim.sub = '${STAFF}';`)
    const ok = await db.query('select public.complete_quick_checkout_order($1, $2::jsonb) as r', ['b0000000-0000-4000-8000-000000000001',
      JSON.stringify([{ product_id: K1, product_ids_snapshot: [K1, K2, K3], display_name_snapshot: 'Bánh bông lan bơ nho Kinh Đô', quantity: 1, unit_price_vnd: 5000 }])])
    assert.equal(ok.rows[0].r.status, 'completed')

    await assert.rejects(
      db.query('select public.complete_quick_checkout_order($1, $2::jsonb)', ['b0000000-0000-4000-8000-000000000002',
        JSON.stringify([{ product_id: A, product_ids_snapshot: [A, B], display_name_snapshot: 'Bia', quantity: 1, unit_price_vnd: 16000 }])]),
      /CHECKOUT_PRODUCT_GROUP_NOT_VERIFIED/, 'Lon and Thùng are different selling units')
  } finally {
    await db.close()
  }
})

test('retiring Quick Checkout revokes the write RPCs and keeps every row', async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      create role authenticated; create role anon; create schema auth;
      create table auth.users (id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      create table public.profiles (id uuid primary key, role text, is_active boolean);
      create table public.products (id uuid primary key, product_name text not null, product_code text, unit text not null, status text not null);
      create table public.price_history (
        id uuid primary key, product_id uuid not null, import_date date not null,
        unit_price_after_vat numeric, suggested_retail_price numeric,
        is_active_price boolean not null, row_type text, created_at timestamptz not null);
      insert into auth.users values ('${STAFF}');
      insert into public.profiles values ('${STAFF}', 'STAFF', true);
      insert into public.products values ('${A}', 'Bia Heineken Silver 250ml', null, 'Lon', 'ACTIVE');
    `)
    await db.exec(core)
    await db.exec(fixes)
    await db.exec(unitFold)
    await db.exec(`set role authenticated; set request.jwt.claim.sub = '${STAFF}';`)
    const before = await db.query('select public.complete_quick_checkout_order($1, $2::jsonb) as r', ['c0000000-0000-4000-8000-000000000001',
      JSON.stringify([{ product_id: A, product_ids_snapshot: [A], display_name_snapshot: 'Bia', quantity: 1, unit_price_vnd: 16000 }])])
    assert.equal(before.rows[0].r.status, 'completed')
    await db.exec('reset role')
    await db.exec(retire)
    await db.exec('set role authenticated')
    for (const call of [
      ['select public.complete_quick_checkout_order($1, $2::jsonb)', ['c0000000-0000-4000-8000-000000000002', '[]']],
      ['select public.confirm_quick_checkout_barcode($1, $2)', ['8934588012112', A]],
      ['select public.set_quick_checkout_selling_price($1, $2)', [A, 17000]],
    ]) await assert.rejects(db.query(...call), /permission denied/)
    const kept = await db.query('select count(*)::int as n from public.quick_checkout_orders')
    assert.equal(kept.rows[0].n, 1, 'history is readable and untouched')
    assert.doesNotMatch(retire.replace(/--.*$/gm, ''), /\b(drop|delete|truncate|update)\b/i)
  } finally {
    await db.close()
  }
})
