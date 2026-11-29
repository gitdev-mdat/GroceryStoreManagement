import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

const migration = await readFile(new URL('../supabase/migrations/20261129130000_revenue_import_engine.sql', import.meta.url), 'utf8')
const owner = '11111111-1111-4111-8111-111111111111'
const otherOwner = '22222222-2222-4222-8222-222222222222'
const sessionId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const fileId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const pageId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'

test('PostgreSQL migration is additive, owner-scoped, exact-VND, auditable and idempotent', async t => {
  const db = new PGlite()
  t.after(() => db.close())

  await db.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users (id uuid primary key);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    CREATE SCHEMA storage;
    CREATE TABLE storage.buckets (id text primary key, name text not null, public boolean not null, file_size_limit bigint, allowed_mime_types text[]);
    CREATE TABLE storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text not null, name text not null, unique(bucket_id, name));
    CREATE FUNCTION storage.foldername(p_name text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$ SELECT (string_to_array(p_name, '/'))[1:2] $$;
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    CREATE TABLE public.sales_tickets (id uuid primary key, sale_date date not null, total_amount numeric not null, notes text);
    CREATE TABLE public.closed_periods (id uuid primary key, period_month text not null unique);
    INSERT INTO auth.users (id) VALUES ('${owner}'), ('${otherOwner}');
    INSERT INTO public.sales_tickets (id, sale_date, total_amount, notes) VALUES ('33333333-3333-4333-8333-333333333333', '2026-03-01', 54145000, 'reported source');
  `)

  await db.exec(migration)
  await db.exec(migration)

  const existing = await db.query("select total_amount, notes from sales_tickets where sale_date = '2026-03-01'")
  assert.deepEqual(existing.rows, [{ total_amount: '54145000', notes: 'reported source' }])

  await db.exec(`set request.jwt.claim.sub = '${owner}'; set role authenticated;`)
  await db.query('insert into revenue_import_sessions (id, import_type, label) values ($1, $2, $3)', [sessionId, 's2a', 'March archive'])
  await db.query(
    'insert into revenue_import_files (id, session_id, display_name, storage_path, file_sha256, byte_size) values ($1, $2, $3, $4, $5, $6)',
    [fileId, sessionId, 'source.pdf', `${owner}/${sessionId}/${fileId}.pdf`, 'a'.repeat(64), 123],
  )
  await db.query('insert into revenue_import_pages (id, session_id, file_id, pdf_page_index) values ($1, $2, $3, 1)', [pageId, sessionId, fileId])

  await assert.rejects(
    db.query("insert into revenue_import_records (session_id,page_id,record_type,row_index,amount,validation_status) values ($1,$2,'s2a',1,1.5,'valid')", [sessionId, pageId]),
    /revenue_import_records_amount_check|check constraint/i,
  )
  await assert.rejects(
    db.query("insert into revenue_import_records (session_id,page_id,record_type,row_index,transaction_date,credit_amount,validation_status) values ($1,$2,'bank',1,'2026-03-01',100,'valid')", [sessionId, pageId]),
    /IMPORT_RECORD_TYPE_MISMATCH/,
  )

  await db.query("insert into revenue_import_records (session_id,page_id,record_type,row_index,transaction_date,amount,validation_status) values ($1,$2,'s2a',1,'2026-03-01',54145000,'valid')", [sessionId, pageId])
  await db.query("update revenue_import_pages set state='processing' where id=$1", [pageId])
  await db.query("update revenue_import_pages set state='extracted' where id=$1", [pageId])
  await db.query("update revenue_import_pages set state='validated' where id=$1", [pageId])
  await db.query("update revenue_import_pages set state='verified' where id=$1", [pageId])
  await assert.rejects(db.query("update revenue_import_pages set state='needs_review' where id=$1", [pageId]), /VERIFIED_PAGE_IMMUTABLE/)

  await db.exec(`set request.jwt.claim.sub = '${otherOwner}';`)
  const isolated = await db.query('select count(*)::integer as count from revenue_import_sessions')
  assert.equal(isolated.rows[0].count, 0)
  await db.exec('reset role;')

  const events = await db.query('select count(*)::integer as count from revenue_import_events where session_id=$1', [sessionId])
  assert.ok(events.rows[0].count >= 5)
  const bucket = await db.query("select public from storage.buckets where id='revenue-import-private'")
  assert.deepEqual(bucket.rows, [{ public: false }])
  const protectedRevenue = await db.query("select total_amount from sales_tickets where sale_date='2026-03-01'")
  assert.deepEqual(protectedRevenue.rows, [{ total_amount: '54145000' }])
})
