-- S1a-HKD focus (11/2026): exact amounts, store-closed days, change history,
-- close snapshots and a user-maintained annual filing status.
--
-- Safe to run more than once. Adds tables/columns/triggers only:
-- no DROP of data, no UPDATE or DELETE of existing revenue, invoices or prices.

begin;

-- 1. Revenue amounts are whole đồng and never negative (existing rows already comply).
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'sales_tickets_amount_whole_nonneg') then
    alter table public.sales_tickets
      add constraint sales_tickets_amount_whole_nonneg
      check (total_amount >= 0 and total_amount = trunc(total_amount)) not valid;
  end if;
end $$;
alter table public.sales_tickets validate constraint sales_tickets_amount_whole_nonneg;

-- 2. Store-closed (non-operating) days. A day is either a revenue row (possibly 0 đ,
--    explicitly confirmed) or a closed mark, never both; a missing day has neither.
create table if not exists public.revenue_day_marks (
  sale_date  date primary key,
  status     text not null default 'closed' check (status in ('closed')),
  note       text,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
alter table public.revenue_day_marks enable row level security;
drop policy if exists revenue_day_marks_auth_all on public.revenue_day_marks;
create policy revenue_day_marks_auth_all on public.revenue_day_marks
  for all to authenticated using (true) with check (true);
grant select, insert, update, delete on public.revenue_day_marks to authenticated;

-- Same closed-accounting-period guard as sales_tickets (the function only reads sale_date).
drop trigger if exists revenue_day_marks_closed_period_guard on public.revenue_day_marks;
create trigger revenue_day_marks_closed_period_guard
  before insert or update or delete on public.revenue_day_marks
  for each row execute function public.guard_sales_ticket_closed_period();

create or replace function public.guard_day_mark_without_revenue()
returns trigger language plpgsql set search_path = public as $$
begin
  if exists (select 1 from public.sales_tickets where sale_date = new.sale_date) then
    raise exception 'DAY_HAS_REVENUE:%', new.sale_date
      using hint = 'Ngày này đã có doanh thu; xóa doanh thu trước khi đánh dấu nghỉ bán.';
  end if;
  return new;
end $$;
drop trigger if exists revenue_day_marks_no_revenue on public.revenue_day_marks;
create trigger revenue_day_marks_no_revenue
  before insert or update on public.revenue_day_marks
  for each row execute function public.guard_day_mark_without_revenue();

-- Recording revenue for a day removes its "closed" mark automatically.
create or replace function public.clear_day_mark_on_revenue()
returns trigger language plpgsql set search_path = public as $$
begin
  delete from public.revenue_day_marks where sale_date = new.sale_date;
  return new;
end $$;
drop trigger if exists sales_tickets_clear_day_mark on public.sales_tickets;
create trigger sales_tickets_clear_day_mark
  after insert or update of sale_date on public.sales_tickets
  for each row execute function public.clear_day_mark_on_revenue();

-- 3. Change history: every insert, change and delete of a revenue row is logged
--    with the old and new amount, time and user. Rows are never edited.
create table if not exists public.revenue_audit_log (
  id          bigint generated always as identity primary key,
  sale_date   date,
  period_month text,
  action      text not null check (action in ('insert', 'update', 'delete', 'close_period', 'reopen_period')),
  old_amount  numeric,
  new_amount  numeric,
  old_notes   text,
  new_notes   text,
  reason      text,
  snapshot    jsonb,
  changed_at  timestamptz not null default now(),
  changed_by  uuid default auth.uid()
);
create index if not exists revenue_audit_log_sale_date_idx on public.revenue_audit_log (sale_date);
create index if not exists revenue_audit_log_changed_at_idx on public.revenue_audit_log (changed_at desc);
alter table public.revenue_audit_log enable row level security;
drop policy if exists revenue_audit_log_auth_read on public.revenue_audit_log;
create policy revenue_audit_log_auth_read on public.revenue_audit_log
  for select to authenticated using (true);
grant select on public.revenue_audit_log to authenticated;
-- No insert/update/delete grant: only the SECURITY DEFINER triggers below write it.

create or replace function public.log_sales_ticket_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into revenue_audit_log (sale_date, action, new_amount, new_notes)
    values (new.sale_date, 'insert', new.total_amount, new.notes);
    return new;
  elsif tg_op = 'UPDATE' then
    if new.total_amount is distinct from old.total_amount
       or new.sale_date is distinct from old.sale_date
       or new.notes is distinct from old.notes then
      insert into revenue_audit_log (sale_date, action, old_amount, new_amount, old_notes, new_notes)
      values (new.sale_date, 'update', old.total_amount, new.total_amount, old.notes, new.notes);
    end if;
    return new;
  else
    insert into revenue_audit_log (sale_date, action, old_amount, old_notes)
    values (old.sale_date, 'delete', old.total_amount, old.notes);
    return old;
  end if;
end $$;
drop trigger if exists sales_tickets_audit on public.sales_tickets;
create trigger sales_tickets_audit
  after insert or update or delete on public.sales_tickets
  for each row execute function public.log_sales_ticket_change();

-- 4. Closing a month stores a reproducible snapshot of that month's S1a-HKD rows;
--    reopening keeps the old snapshot in the history together with the reason.
alter table public.closed_periods add column if not exists snapshot_total numeric;
alter table public.closed_periods add column if not exists snapshot_days integer;
alter table public.closed_periods add column if not exists snapshot jsonb;
alter table public.closed_periods add column if not exists reopen_reason text;

create or replace function public.snapshot_closed_period()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  rows_json jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object('sale_date', s.sale_date, 'total_amount', s.total_amount, 'notes', s.notes) order by s.sale_date), '[]'::jsonb)
    into rows_json
    from sales_tickets s
   where to_char(s.sale_date, 'YYYY-MM') = new.period_month;
  new.snapshot := rows_json;
  new.snapshot_days := jsonb_array_length(rows_json);
  new.snapshot_total := (select coalesce(sum((r->>'total_amount')::numeric), 0) from jsonb_array_elements(rows_json) r);
  return new;
end $$;
drop trigger if exists closed_periods_snapshot on public.closed_periods;
create trigger closed_periods_snapshot
  before insert on public.closed_periods
  for each row execute function public.snapshot_closed_period();

create or replace function public.log_closed_period_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into revenue_audit_log (period_month, action, new_amount, snapshot)
    values (new.period_month, 'close_period', new.snapshot_total, new.snapshot);
    return new;
  else
    insert into revenue_audit_log (period_month, action, old_amount, reason, snapshot)
    values (old.period_month, 'reopen_period', old.snapshot_total, old.reopen_reason, old.snapshot);
    return old;
  end if;
end $$;
drop trigger if exists closed_periods_audit on public.closed_periods;
create trigger closed_periods_audit
  after insert or delete on public.closed_periods
  for each row execute function public.log_closed_period_change();

-- 5. Annual revenue notice (Mẫu 01/TKN-CNKD) status, maintained by the owner.
--    The app is a preparation tool: it never submits anything to the tax authority.
create table if not exists public.tax_year_filings (
  tax_year     integer primary key check (tax_year between 2020 and 2100),
  status       text not null default 'not_prepared'
               check (status in ('not_prepared', 'prepared', 'submitted', 'needs_supplement')),
  submitted_on date,
  reference    text,
  note         text,
  updated_at   timestamptz not null default now(),
  updated_by   uuid default auth.uid()
);
alter table public.tax_year_filings enable row level security;
drop policy if exists tax_year_filings_auth_all on public.tax_year_filings;
create policy tax_year_filings_auth_all on public.tax_year_filings
  for all to authenticated using (true) with check (true);
grant select, insert, update, delete on public.tax_year_filings to authenticated;

commit;

-- Ask PostgREST to pick up the new tables right away.
notify pgrst, 'reload schema';
