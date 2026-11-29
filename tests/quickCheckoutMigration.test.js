import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { calculateMinimumSellingPrice } from '../src/lib/pricingPolicy.js'

const migration = await readFile(new URL('../supabase/migrations/20261129063016_quick_checkout_core.sql', import.meta.url), 'utf8')
const rollback = await readFile(new URL('../supabase/rollback/quick_checkout_core.sql', import.meta.url), 'utf8')

test('Quick Checkout migration enforces authenticated append-only, idempotent orders and safe rollback', async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      create role authenticated;
      create role anon;
      create schema auth;
      create table auth.users (id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      create table public.profiles (id uuid primary key, role text, is_active boolean);
      create table public.products (
        id uuid primary key, product_name text not null, product_code text,
        unit text not null, status text not null
      );
      create table public.price_history (
        id uuid primary key, product_id uuid not null, import_date date not null,
        unit_price_after_vat numeric, suggested_retail_price numeric,
        is_active_price boolean not null, row_type text, created_at timestamptz not null
      );
      insert into auth.users values ('11111111-1111-4111-8111-111111111111');
      insert into auth.users values ('99999999-9999-4999-8999-999999999999');
      insert into public.profiles values ('11111111-1111-4111-8111-111111111111', 'STAFF', true);
      insert into public.profiles values ('99999999-9999-4999-8999-999999999999', 'STAFF', true);
      insert into public.products values ('22222222-2222-4222-8222-222222222222', 'Nước ngọt mẫu 330ml', 'SAMPLE330', 'Lon', 'ACTIVE');
      insert into public.products values ('33333333-3333-4333-8333-333333333333', 'Nước ngọt mẫu 330ml - tên nguồn khác', 'SAMPLE2', 'Lon', 'ACTIVE');
      insert into public.products values ('497938de-54a0-4841-9971-1621648490ab', 'Sản phẩm NDFC: chiết khấu', null, 'Kỳ', 'ACTIVE');
      insert into public.price_history values (
        '55555555-5555-4555-8555-555555555555',
        '33333333-3333-4333-8333-333333333333', current_date,
        3500, 5000, true, 'MUA', now()
      );
    `)
    await db.exec(migration)

    const valid = await db.query("select public.quick_checkout_is_valid_gtin('036000291452') as valid")
    const invalid = await db.query("select public.quick_checkout_is_valid_gtin('036000291453') as valid")
    assert.equal(valid.rows[0].valid, true)
    assert.equal(invalid.rows[0].valid, false)
    for (const cost of [14_000, 14_775, 14_776, 20_600]) {
      const sqlPrice = await db.query('select public.quick_checkout_minimum_selling_price($1::numeric) as price', [cost])
      assert.equal(sqlPrice.rows[0].price, calculateMinimumSellingPrice(cost))
    }

    await db.exec(`set role authenticated; set request.jwt.claim.sub = '11111111-1111-4111-8111-111111111111';`)
    const mapping = await db.query(
      'select public.confirm_quick_checkout_barcode($1, $2, null) as result',
      ['036000291452', '22222222-2222-4222-8222-222222222222'],
    )
    assert.equal(mapping.rows[0].result.status, 'created')

    await db.query(
      'select public.confirm_quick_checkout_barcode($1, $2, null) as result',
      ['4006381333931', '33333333-3333-4333-8333-333333333333'],
    )
    await assert.rejects(
      db.query('select public.confirm_quick_checkout_barcode($1, $2, $3)', [
        '4006381333931', '22222222-2222-4222-8222-222222222222', 'staff correction reason',
      ]),
      /BARCODE_MAPPING_CONFLICT_REQUIRES_ADMIN_REASON/,
    )
    await db.exec(`reset role;
      update public.profiles set role = 'ADMIN' where id = '11111111-1111-4111-8111-111111111111';
      set role authenticated;`)
    const corrected = await db.query(
      'select public.confirm_quick_checkout_barcode($1, $2, $3) as result',
      ['4006381333931', '22222222-2222-4222-8222-222222222222', 'Verified against package unit'],
    )
    assert.equal(corrected.rows[0].result.status, 'corrected')
    assert.equal((await db.query("select count(*)::int as count from public.quick_checkout_barcode_mapping_events where action = 'corrected'")).rows[0].count, 1)

    const key = '33333333-3333-4333-8333-333333333333'
    const items = [{
      product_id: '22222222-2222-4222-8222-222222222222', quantity: 2,
      product_ids_snapshot: ['22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333'],
      display_name_snapshot: 'Nước ngọt mẫu 330ml', unit_price_vnd: 3500,
      purchase_source_product_id: '33333333-3333-4333-8333-333333333333',
      purchase_source_history_id: '55555555-5555-4555-8555-555555555555',
      barcode: '036000291452',
    }]
    const completed = await db.query(
      'select public.complete_quick_checkout_order($1, $2::jsonb) as result',
      [key, JSON.stringify(items)],
    )
    assert.equal(completed.rows[0].result.status, 'completed')
    assert.equal(completed.rows[0].result.total_amount_vnd, 7_000)
    const repeated = await db.query(
      'select public.complete_quick_checkout_order($1, $2::jsonb) as result',
      [key, JSON.stringify(items)],
    )
    assert.equal(repeated.rows[0].result.status, 'already_completed')
    await db.exec("set request.jwt.claim.sub = '99999999-9999-4999-8999-999999999999';")
    await assert.rejects(
      db.query('select public.complete_quick_checkout_order($1, $2::jsonb)', [key, JSON.stringify(items)]),
      /IDEMPOTENCY_KEY_NOT_OWNED/,
    )
    await db.exec("set request.jwt.claim.sub = '11111111-1111-4111-8111-111111111111';")
    assert.equal((await db.query('select count(*)::int as count from public.quick_checkout_orders')).rows[0].count, 1)
    assert.equal((await db.query('select count(*)::int as count from public.quick_checkout_order_items')).rows[0].count, 1)
    const snapshots = await db.query('select purchase_price_snapshot_vnd, minimum_price_snapshot_vnd from public.quick_checkout_order_items')
    assert.equal(Number(snapshots.rows[0].purchase_price_snapshot_vnd), 3500)
    assert.equal(Number(snapshots.rows[0].minimum_price_snapshot_vnd), 4000)
    assert.equal((await db.query('select below_minimum from public.quick_checkout_order_items')).rows[0].below_minimum, true)

    await assert.rejects(
      db.query('select public.complete_quick_checkout_order($1, $2::jsonb)', [
        '77777777-7777-4777-8777-777777777777',
        JSON.stringify([{ ...items[0], purchase_source_history_id: '88888888-8888-4888-8888-888888888888' }]),
      ]),
      /CHECKOUT_PRICE_BOOK_CHANGED/,
    )

    await assert.rejects(
      db.query('select public.complete_quick_checkout_order($1, $2::jsonb)', [
        '66666666-6666-4666-8666-666666666666',
        JSON.stringify([{
          product_id: '497938de-54a0-4841-9971-1621648490ab',
          product_ids_snapshot: ['497938de-54a0-4841-9971-1621648490ab'],
          display_name_snapshot: 'Sản phẩm NDFC chiết khấu',
          quantity: 1, unit_price_vnd: 1000,
          purchase_source_product_id: null, purchase_source_history_id: null,
        }]),
      ]),
      /CHECKOUT_PRODUCT_UNAVAILABLE/,
    )

    await assert.rejects(
      db.query('select public.complete_quick_checkout_order($1, $2::jsonb)', [key, JSON.stringify([{ ...items[0], unit_price_vnd: 6000 }])]),
      /IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_ITEMS/,
    )
    await assert.rejects(
      db.query('insert into public.quick_checkout_orders (idempotency_key, request_fingerprint, created_by) values ($1, $2, $3)', [
        '44444444-4444-4444-8444-444444444444', '0123456789abcdef0123456789abcdef', '11111111-1111-4111-8111-111111111111',
      ]),
      /permission denied|row-level security/i,
    )

    await db.exec('reset role; reset request.jwt.claim.sub;')
    await db.exec(rollback)
    assert.equal((await db.query('select count(*)::int as count from public.quick_checkout_orders')).rows[0].count, 1)
    await db.exec(`set role authenticated; set request.jwt.claim.sub = '11111111-1111-4111-8111-111111111111';`)
    await assert.rejects(
      db.query('select public.complete_quick_checkout_order($1, $2::jsonb)', [key, JSON.stringify(items)]),
      /permission denied/i,
    )
  } finally {
    await db.close()
  }
})
