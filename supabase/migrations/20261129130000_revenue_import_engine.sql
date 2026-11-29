-- Revenue document import checkpoints and private source storage.
-- Additive only: this migration never changes sales_tickets, invoices, or locks.

begin;

create table if not exists public.revenue_import_sessions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id),
  import_type text not null check (import_type in ('s2a', 'bank_statement')),
  status text not null default 'draft'
    check (status in ('draft', 'uploading', 'processing', 'needs_review', 'ready', 'failed', 'completed')),
  label text not null default '',
  statement_identity text,
  statement_period_start date,
  statement_period_end date,
  statement_report_date date,
  expected_page_count integer check (expected_page_count is null or expected_page_count > 0),
  source_account_reference text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_checkpoint_at timestamptz,
  unique (id, owner_id),
  check (statement_period_end is null or statement_period_start is null or statement_period_end >= statement_period_start)
);

create table if not exists public.revenue_import_files (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  owner_id uuid not null default auth.uid(),
  display_name text not null,
  storage_path text not null unique,
  file_sha256 text not null check (file_sha256 ~ '^[0-9a-f]{64}$'),
  mime_type text not null default 'application/pdf' check (mime_type = 'application/pdf'),
  byte_size bigint not null check (byte_size > 0),
  page_count integer check (page_count is null or page_count > 0),
  state text not null default 'uploading'
    check (state in ('uploading', 'uploaded', 'processing', 'needs_review', 'failed', 'duplicate')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, file_sha256),
  unique (id, session_id, owner_id),
  foreign key (session_id, owner_id)
    references public.revenue_import_sessions (id, owner_id) on delete restrict
);

create table if not exists public.revenue_import_pages (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  file_id uuid not null,
  owner_id uuid not null default auth.uid(),
  pdf_page_index integer not null check (pdf_page_index > 0),
  printed_page_number integer check (printed_page_number is null or printed_page_number > 0),
  content_sha256 text check (content_sha256 is null or content_sha256 ~ '^[0-9a-f]{64}$'),
  perceptual_hash text check (perceptual_hash is null or perceptual_hash ~ '^[0-9a-f]{16,64}$'),
  source_kind text not null default 'unknown' check (source_kind in ('text', 'image', 'mixed', 'unknown')),
  extraction_method text check (extraction_method is null or extraction_method in ('pdf_text', 'gemini_vision', 'manual')),
  state text not null default 'pending'
    check (state in ('pending', 'processing', 'extracted', 'validated', 'needs_review', 'failed', 'duplicate_candidate', 'verified')),
  ocr_result jsonb,
  validation_results jsonb not null default '{}'::jsonb,
  retry_count integer not null default 0 check (retry_count >= 0),
  error_code text,
  error_message text,
  processed_at timestamptz,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (file_id, pdf_page_index),
  unique (id, session_id, owner_id),
  foreign key (file_id, session_id, owner_id)
    references public.revenue_import_files (id, session_id, owner_id) on delete restrict,
  foreign key (session_id, owner_id)
    references public.revenue_import_sessions (id, owner_id) on delete restrict
);

create table if not exists public.revenue_import_records (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  page_id uuid not null,
  owner_id uuid not null default auth.uid(),
  record_type text not null check (record_type in ('s2a', 'bank')),
  row_index integer not null check (row_index > 0),
  source_row integer check (source_row is null or source_row > 0),
  printed_page_number integer check (printed_page_number is null or printed_page_number > 0),
  transaction_date date,
  document_date date,
  document_reference text,
  description text,
  category text,
  tax_rate numeric(6, 3) check (tax_rate is null or tax_rate >= 0),
  amount numeric check (amount is null or (amount >= 0 and amount = trunc(amount))),
  debit_amount numeric check (debit_amount is null or (debit_amount >= 0 and debit_amount = trunc(debit_amount))),
  credit_amount numeric check (credit_amount is null or (credit_amount >= 0 and credit_amount = trunc(credit_amount))),
  running_balance numeric check (running_balance is null or running_balance = trunc(running_balance)),
  reference text,
  classification text not null default 'uncertain'
    check (classification in ('sales_receipt', 'internal_transfer', 'cash_deposit_already_recorded', 'loan_or_capital', 'refund', 'other_non_sales', 'uncertain')),
  classification_note text,
  classification_confirmed_at timestamptz,
  validation_status text not null default 'pending'
    check (validation_status in ('pending', 'valid', 'needs_review', 'invalid')),
  uncertain_fields text[] not null default '{}',
  duplicate_of uuid references public.revenue_import_records(id) on delete restrict,
  possible_duplicate_of uuid references public.revenue_import_records(id) on delete restrict,
  duplicate_reason text,
  fingerprint text,
  raw_fields jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (page_id, row_index),
  foreign key (page_id, session_id, owner_id)
    references public.revenue_import_pages (id, session_id, owner_id) on delete restrict,
  foreign key (session_id, owner_id)
    references public.revenue_import_sessions (id, owner_id) on delete restrict,
  check (
    (record_type = 's2a' and debit_amount is null and credit_amount is null and running_balance is null)
    or (record_type = 'bank' and amount is null and tax_rate is null)
  ),
  check (not (coalesce(debit_amount, 0) > 0 and coalesce(credit_amount, 0) > 0)),
  check (
    classification <> 'sales_receipt'
    or (record_type = 'bank'
      and validation_status = 'valid'
      and transaction_date is not null
      and credit_amount > 0
      and cardinality(uncertain_fields) = 0
      and duplicate_of is null
      and classification_confirmed_at is not null)
  )
);

create table if not exists public.revenue_reconciliation_records (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  owner_id uuid not null default auth.uid(),
  report_date date not null,
  bank_inflows numeric not null default 0 check (bank_inflows >= 0 and bank_inflows = trunc(bank_inflows)),
  verified_bank_sales numeric not null default 0 check (verified_bank_sales >= 0 and verified_bank_sales = trunc(verified_bank_sales)),
  cash_deposits_already_recorded numeric not null default 0 check (cash_deposits_already_recorded >= 0 and cash_deposits_already_recorded = trunc(cash_deposits_already_recorded)),
  other_non_sales_receipts numeric not null default 0 check (other_non_sales_receipts >= 0 and other_non_sales_receipts = trunc(other_non_sales_receipts)),
  unresolved_credits numeric not null default 0 check (unresolved_credits >= 0 and unresolved_credits = trunc(unresolved_credits)),
  existing_s1a_total numeric check (existing_s1a_total is null or (existing_s1a_total >= 0 and existing_s1a_total = trunc(existing_s1a_total))),
  reported_s2a_total numeric check (reported_s2a_total is null or (reported_s2a_total >= 0 and reported_s2a_total = trunc(reported_s2a_total))),
  independently_supported_cash numeric check (independently_supported_cash is null or (independently_supported_cash >= 0 and independently_supported_cash = trunc(independently_supported_cash))),
  status text not null check (status in ('no_s1a_entry', 'below_recorded_total', 'equal_recorded_total', 'bank_sales_exceed_recorded_total', 'needs_review')),
  findings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (session_id, report_date),
  foreign key (session_id, owner_id)
    references public.revenue_import_sessions (id, owner_id) on delete restrict
);

create table if not exists public.revenue_import_events (
  id bigint generated always as identity primary key,
  session_id uuid not null,
  owner_id uuid not null,
  actor_id uuid default auth.uid(),
  entity_type text not null,
  entity_id uuid not null,
  action text not null check (action in ('insert', 'update')),
  summary jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  foreign key (session_id, owner_id)
    references public.revenue_import_sessions (id, owner_id) on delete restrict
);

create index if not exists revenue_import_sessions_owner_recent_idx
  on public.revenue_import_sessions (owner_id, updated_at desc);
create index if not exists revenue_import_files_session_idx
  on public.revenue_import_files (session_id, created_at);
create index if not exists revenue_import_pages_session_state_idx
  on public.revenue_import_pages (session_id, state, printed_page_number);
create index if not exists revenue_import_records_session_date_idx
  on public.revenue_import_records (session_id, transaction_date, classification, validation_status);
create index if not exists revenue_import_records_fingerprint_idx
  on public.revenue_import_records (owner_id, fingerprint)
  where fingerprint is not null;
create index if not exists revenue_reconciliation_session_date_idx
  on public.revenue_reconciliation_records (session_id, report_date);
create index if not exists revenue_import_events_session_recent_idx
  on public.revenue_import_events (session_id, created_at desc);

create or replace function public.touch_revenue_import_updated_at()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create or replace function public.audit_revenue_import_change()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  session_key uuid;
  owner_key uuid;
  entity_key uuid;
  action_name text;
  summary_data jsonb := '{}'::jsonb;
begin
  action_name := case when tg_op = 'INSERT' then 'insert' else 'update' end;

  if tg_table_name = 'revenue_import_sessions' then
    session_key := new.id;
    owner_key := new.owner_id;
    entity_key := new.id;
    summary_data := jsonb_build_object('import_type', new.import_type, 'status', new.status);
  elsif tg_table_name = 'revenue_import_files' then
    session_key := new.session_id;
    owner_key := new.owner_id;
    entity_key := new.id;
    summary_data := jsonb_build_object('state', new.state, 'page_count', new.page_count);
  elsif tg_table_name = 'revenue_import_pages' then
    session_key := new.session_id;
    owner_key := new.owner_id;
    entity_key := new.id;
    summary_data := jsonb_build_object('pdf_page_index', new.pdf_page_index,
      'printed_page_number', new.printed_page_number, 'state', new.state, 'error_code', new.error_code);
  elsif tg_table_name = 'revenue_import_records' then
    session_key := new.session_id;
    owner_key := new.owner_id;
    entity_key := new.id;
    summary_data := jsonb_build_object('record_type', new.record_type, 'row_index', new.row_index,
      'transaction_date', new.transaction_date, 'amount', new.amount,
      'debit_amount', new.debit_amount, 'credit_amount', new.credit_amount,
      'running_balance', new.running_balance, 'classification', new.classification,
      'validation_status', new.validation_status, 'duplicate_of', new.duplicate_of,
      'old', case when tg_op = 'UPDATE' then jsonb_build_object(
        'transaction_date', old.transaction_date, 'amount', old.amount,
        'debit_amount', old.debit_amount, 'credit_amount', old.credit_amount,
        'running_balance', old.running_balance, 'classification', old.classification,
        'validation_status', old.validation_status, 'duplicate_of', old.duplicate_of
      ) else null end);
  elsif tg_table_name = 'revenue_reconciliation_records' then
    session_key := new.session_id;
    owner_key := new.owner_id;
    entity_key := new.id;
    summary_data := jsonb_build_object('report_date', new.report_date, 'status', new.status,
      'bank_inflows', new.bank_inflows, 'verified_bank_sales', new.verified_bank_sales,
      'existing_s1a_total', new.existing_s1a_total, 'reported_s2a_total', new.reported_s2a_total);
  else
    return new;
  end if;

  insert into public.revenue_import_events (session_id, owner_id, actor_id, entity_type, entity_id, action, summary)
  values (session_key, owner_key, auth.uid(), tg_table_name, entity_key, action_name, summary_data);
  return new;
end;
$$;

create or replace function public.guard_revenue_import_page_state()
returns trigger language plpgsql set search_path = public as $$
declare
  unresolved_count integer;
  allowed_transition boolean := false;
begin
  if old.state = 'verified' and new.state <> old.state then
    raise exception 'VERIFIED_PAGE_IMMUTABLE:%', old.id;
  end if;
  allowed_transition := new.state = old.state
    or (old.state = 'pending' and new.state in ('processing', 'extracted', 'failed', 'needs_review'))
    or (old.state = 'processing' and new.state in ('extracted', 'validated', 'needs_review', 'failed'))
    or (old.state = 'extracted' and new.state in ('validated', 'needs_review', 'failed'))
    or (old.state = 'validated' and new.state in ('verified', 'needs_review', 'failed'))
    or (old.state = 'needs_review' and new.state in ('processing', 'validated', 'verified', 'failed'))
    or (old.state = 'failed' and new.state = 'processing')
    or (old.state = 'duplicate_candidate' and new.state in ('processing', 'needs_review', 'verified'));
  if not allowed_transition then
    raise exception 'PAGE_TRANSITION_INVALID:%:%:%', old.id, old.state, new.state;
  end if;
  if new.state = 'verified' and old.state not in ('validated', 'needs_review', 'duplicate_candidate') then
    raise exception 'PAGE_NOT_READY_TO_VERIFY:%', old.id;
  end if;
  if new.state = 'verified' then
    select count(*) into unresolved_count
      from public.revenue_import_records r
     where r.page_id = old.id
       and (r.validation_status <> 'valid'
         or (r.record_type = 'bank' and r.classification = 'uncertain'));
    if unresolved_count > 0 then
      raise exception 'PAGE_HAS_UNRESOLVED_ROWS:%', old.id;
    end if;
  end if;
  if new.retry_count < old.retry_count then
    raise exception 'PAGE_RETRY_COUNT_CANNOT_DECREASE:%', old.id;
  end if;
  return new;
end;
$$;

create or replace function public.guard_revenue_import_record_source()
returns trigger language plpgsql set search_path = public as $$
declare
  session_type text;
begin
  select import_type into session_type
    from public.revenue_import_sessions
   where id = new.session_id and owner_id = new.owner_id;
  if session_type is null or session_type <> new.record_type then
    raise exception 'IMPORT_RECORD_TYPE_MISMATCH:%', new.id;
  end if;
  return new;
end;
$$;

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'revenue_import_sessions', 'revenue_import_files', 'revenue_import_pages',
    'revenue_import_records', 'revenue_reconciliation_records'
  ] loop
    execute format('drop trigger if exists %I_touch_updated_at on public.%I', table_name, table_name);
    execute format('create trigger %I_touch_updated_at before update on public.%I for each row execute function public.touch_revenue_import_updated_at()', table_name, table_name);
    execute format('drop trigger if exists %I_audit_change on public.%I', table_name, table_name);
    execute format('create trigger %I_audit_change after insert or update on public.%I for each row execute function public.audit_revenue_import_change()', table_name, table_name);
    execute format('alter table public.%I enable row level security', table_name);
  end loop;
end;
$$;

drop trigger if exists revenue_import_pages_state_guard on public.revenue_import_pages;
create trigger revenue_import_pages_state_guard before update on public.revenue_import_pages
  for each row execute function public.guard_revenue_import_page_state();
drop trigger if exists revenue_import_records_source_guard on public.revenue_import_records;
create trigger revenue_import_records_source_guard before insert or update on public.revenue_import_records
  for each row execute function public.guard_revenue_import_record_source();

alter table public.revenue_import_events enable row level security;

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'revenue_import_sessions', 'revenue_import_files', 'revenue_import_pages',
    'revenue_import_records', 'revenue_reconciliation_records', 'revenue_import_events'
  ] loop
    execute format('drop policy if exists %I_owner_select on public.%I', table_name, table_name);
    if table_name = 'revenue_import_sessions' then
      execute format('create policy %I_owner_select on public.%I for select to authenticated using (owner_id = auth.uid())', table_name, table_name);
    elsif table_name = 'revenue_import_events' then
      execute format('create policy %I_owner_select on public.%I for select to authenticated using (owner_id = auth.uid())', table_name, table_name);
    else
      execute format('create policy %I_owner_select on public.%I for select to authenticated using (owner_id = auth.uid())', table_name, table_name);
    end if;
  end loop;
end;
$$;

drop policy if exists revenue_import_sessions_owner_insert on public.revenue_import_sessions;
create policy revenue_import_sessions_owner_insert on public.revenue_import_sessions
  for insert to authenticated with check (owner_id = auth.uid());
drop policy if exists revenue_import_sessions_owner_update on public.revenue_import_sessions;
create policy revenue_import_sessions_owner_update on public.revenue_import_sessions
  for update to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());

drop policy if exists revenue_import_files_owner_insert on public.revenue_import_files;
create policy revenue_import_files_owner_insert on public.revenue_import_files
  for insert to authenticated with check (owner_id = auth.uid());
drop policy if exists revenue_import_files_owner_update on public.revenue_import_files;
create policy revenue_import_files_owner_update on public.revenue_import_files
  for update to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());

drop policy if exists revenue_import_pages_owner_insert on public.revenue_import_pages;
create policy revenue_import_pages_owner_insert on public.revenue_import_pages
  for insert to authenticated with check (owner_id = auth.uid());
drop policy if exists revenue_import_pages_owner_update on public.revenue_import_pages;
create policy revenue_import_pages_owner_update on public.revenue_import_pages
  for update to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());

drop policy if exists revenue_import_records_owner_insert on public.revenue_import_records;
create policy revenue_import_records_owner_insert on public.revenue_import_records
  for insert to authenticated with check (owner_id = auth.uid());
drop policy if exists revenue_import_records_owner_update on public.revenue_import_records;
create policy revenue_import_records_owner_update on public.revenue_import_records
  for update to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());

drop policy if exists revenue_reconciliation_records_owner_insert on public.revenue_reconciliation_records;
create policy revenue_reconciliation_records_owner_insert on public.revenue_reconciliation_records
  for insert to authenticated with check (owner_id = auth.uid());
drop policy if exists revenue_reconciliation_records_owner_update on public.revenue_reconciliation_records;
create policy revenue_reconciliation_records_owner_update on public.revenue_reconciliation_records
  for update to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());

grant select, insert, update on public.revenue_import_sessions to authenticated;
grant select, insert, update on public.revenue_import_files to authenticated;
grant select, insert, update on public.revenue_import_pages to authenticated;
grant select, insert, update on public.revenue_import_records to authenticated;
grant select, insert, update on public.revenue_reconciliation_records to authenticated;
grant select on public.revenue_import_events to authenticated;
revoke all on public.revenue_import_sessions, public.revenue_import_files, public.revenue_import_pages,
  public.revenue_import_records, public.revenue_reconciliation_records, public.revenue_import_events from anon;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('revenue-import-private', 'revenue-import-private', false, 20971520, array['application/pdf'])
on conflict (id) do nothing;

alter table storage.objects enable row level security;

do $$
begin
  if not exists (
    select 1 from storage.buckets
     where id = 'revenue-import-private'
       and public = false
       and file_size_limit <= 20971520
       and allowed_mime_types @> array['application/pdf']::text[]
  ) then
    raise exception 'REVENUE_IMPORT_BUCKET_MUST_BE_PRIVATE_AND_PDF_ONLY';
  end if;
end;
$$;

drop policy if exists revenue_import_objects_owner_select on storage.objects;
create policy revenue_import_objects_owner_select on storage.objects
  for select to authenticated using (
    bucket_id = 'revenue-import-private'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
drop policy if exists revenue_import_objects_owner_insert on storage.objects;
create policy revenue_import_objects_owner_insert on storage.objects
  for insert to authenticated with check (
    bucket_id = 'revenue-import-private'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
drop policy if exists revenue_import_objects_owner_update on storage.objects;
create policy revenue_import_objects_owner_update on storage.objects
  for update to authenticated using (
    bucket_id = 'revenue-import-private'
    and (storage.foldername(name))[1] = auth.uid()::text
  ) with check (
    bucket_id = 'revenue-import-private'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

commit;

notify pgrst, 'reload schema';
