-- Quick Checkout stores its own itemised internal receipt.
-- It never writes sales_tickets, invoices, S1A or tax records.
-- Keep all completed orders append-only through authenticated RPCs.

begin;

create table public.quick_checkout_orders (
  id uuid primary key default gen_random_uuid(),
  idempotency_key uuid not null unique,
  request_fingerprint text not null check (length(request_fingerprint) = 32),
  created_by uuid not null references auth.users(id) on delete restrict,
  completed_at timestamptz not null default now(),
  total_amount_vnd bigint not null default 0
    check (total_amount_vnd >= 0 and total_amount_vnd <= 9007199254740991),
  created_at timestamptz not null default now()
);

create index quick_checkout_orders_completed_at_idx
  on public.quick_checkout_orders (completed_at desc);

-- Keep invoice adjustment rows matchable in the source catalog while making
-- them ineligible for sale. These product UUIDs were verified in the current
-- catalog audit and are also mirrored by src/lib/nonProductCatalogEntries.js.
create table public.quick_checkout_non_sellable_products (
  product_id uuid primary key references public.products(id) on delete restrict,
  product_name_snapshot text not null,
  reason text not null,
  created_at timestamptz not null default now()
);

insert into public.quick_checkout_non_sellable_products (product_id, product_name_snapshot, reason)
select p.id, p.product_name, excluded.reason
from (values
  ('497938de-54a0-4841-9971-1621648490ab'::uuid, 'Invoice discount, not a retail item.'),
  ('b592bcd8-892e-4a9f-b0b7-113d30767262'::uuid, 'Commercial discount and voucher, not a retail item.'),
  ('213b75fa-2d10-44dc-8070-a23b33915795'::uuid, 'Sales accumulation record, not a retail item.')
) as excluded(product_id, reason)
join public.products p on p.id = excluded.product_id
on conflict (product_id) do nothing;

create table public.quick_checkout_order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.quick_checkout_orders(id) on delete restrict,
  product_id uuid not null references public.products(id) on delete restrict,
  product_ids_snapshot uuid[] not null check (
    cardinality(product_ids_snapshot) between 1 and 100
    and product_id = any(product_ids_snapshot)
  ),
  product_name_snapshot text not null,
  display_name_snapshot text not null check (length(display_name_snapshot) between 1 and 300),
  product_code_snapshot text,
  unit_snapshot text not null,
  quantity integer not null check (quantity between 1 and 999),
  unit_price_vnd bigint not null check (unit_price_vnd > 0 and unit_price_vnd <= 9007199254740991),
  line_total_vnd bigint not null check (line_total_vnd > 0 and line_total_vnd <= 9007199254740991),
  purchase_price_snapshot_vnd numeric
    check (purchase_price_snapshot_vnd is null or (
      purchase_price_snapshot_vnd > 0
      and purchase_price_snapshot_vnd <= 9007199254740991
      and purchase_price_snapshot_vnd = trunc(purchase_price_snapshot_vnd, 6)
    )),
  minimum_price_snapshot_vnd bigint
    check (minimum_price_snapshot_vnd is null or minimum_price_snapshot_vnd > 0),
  -- These source UUIDs are snapshots rather than foreign keys so removing a
  -- source invoice/history row later cannot be blocked by an internal receipt.
  purchase_source_product_id uuid,
  purchase_source_history_id uuid,
  below_minimum boolean not null default false,
  barcode text check (barcode is null or barcode ~ '^[0-9]{8,14}$'),
  created_at timestamptz not null default now(),
  check (line_total_vnd = quantity::bigint * unit_price_vnd),
  check ((purchase_source_product_id is null) = (purchase_source_history_id is null)),
  check (purchase_source_product_id is null or purchase_source_product_id = any(product_ids_snapshot)),
  check ((purchase_price_snapshot_vnd is null) = (minimum_price_snapshot_vnd is null)),
  check ((purchase_price_snapshot_vnd is null) = (purchase_source_history_id is null))
);

create index quick_checkout_order_items_order_idx
  on public.quick_checkout_order_items (order_id);

create index quick_checkout_order_items_product_idx
  on public.quick_checkout_order_items (product_id);

create table public.quick_checkout_barcode_mappings (
  barcode text primary key check (
    barcode ~ '^[0-9]+$' and length(barcode) in (8, 12, 13, 14)
  ),
  product_id uuid not null references public.products(id) on delete restrict,
  product_name_snapshot text not null,
  unit_snapshot text not null,
  verified_by uuid not null references auth.users(id) on delete restrict,
  verified_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.quick_checkout_barcode_mapping_events (
  id uuid primary key default gen_random_uuid(),
  barcode text not null references public.quick_checkout_barcode_mappings(barcode) on delete restrict,
  action text not null check (action in ('created', 'corrected')),
  old_product_id uuid references public.products(id) on delete restrict,
  new_product_id uuid not null references public.products(id) on delete restrict,
  changed_by uuid not null references auth.users(id) on delete restrict,
  reason text,
  created_at timestamptz not null default now()
);

alter table public.quick_checkout_orders enable row level security;
alter table public.quick_checkout_non_sellable_products enable row level security;
alter table public.quick_checkout_order_items enable row level security;
alter table public.quick_checkout_barcode_mappings enable row level security;
alter table public.quick_checkout_barcode_mapping_events enable row level security;

create policy quick_checkout_orders_read_authenticated
  on public.quick_checkout_orders for select to authenticated using (true);
create policy quick_checkout_non_sellable_read_authenticated
  on public.quick_checkout_non_sellable_products for select to authenticated using (true);
create policy quick_checkout_order_items_read_authenticated
  on public.quick_checkout_order_items for select to authenticated using (true);
create policy quick_checkout_barcode_mappings_read_authenticated
  on public.quick_checkout_barcode_mappings for select to authenticated using (true);
create policy quick_checkout_barcode_events_read_authenticated
  on public.quick_checkout_barcode_mapping_events for select to authenticated using (true);

revoke all on public.quick_checkout_orders from public, anon, authenticated;
revoke all on public.quick_checkout_non_sellable_products from public, anon, authenticated;
revoke all on public.quick_checkout_order_items from public, anon, authenticated;
revoke all on public.quick_checkout_barcode_mappings from public, anon, authenticated;
revoke all on public.quick_checkout_barcode_mapping_events from public, anon, authenticated;
grant select on public.quick_checkout_orders to authenticated;
grant select on public.quick_checkout_non_sellable_products to authenticated;
grant select on public.quick_checkout_order_items to authenticated;
grant select on public.quick_checkout_barcode_mappings to authenticated;
grant select on public.quick_checkout_barcode_mapping_events to authenticated;

create or replace function public.quick_checkout_is_valid_gtin(p_barcode text)
returns boolean
language plpgsql
immutable
strict
set search_path = pg_catalog
as $$
declare
  v_length integer := length(p_barcode);
  v_position integer;
  v_sum integer := 0;
  v_digit integer;
begin
  if p_barcode !~ '^[0-9]+$' or v_length not in (8, 12, 13, 14) then
    return false;
  end if;
  for v_position in 1..(v_length - 1) loop
    v_digit := substr(p_barcode, v_length - v_position, 1)::integer;
    v_sum := v_sum + v_digit * case when v_position % 2 = 1 then 3 else 1 end;
  end loop;
  return (10 - (v_sum % 10)) % 10 = substr(p_barcode, v_length, 1)::integer;
end;
$$;

-- Keep the database receipt threshold in parity with pricingPolicy.js. The
-- shared price-book remains the UI source; this exact SQL calculation records
-- the same floor from the verified latest source row at completion time.
create or replace function public.quick_checkout_minimum_selling_price(p_purchase_price numeric)
returns bigint
language plpgsql
immutable
strict
set search_path = pg_catalog
as $$
declare
  v_result numeric;
begin
  if p_purchase_price <= 0
     or p_purchase_price > 9007199254740991
     or p_purchase_price <> trunc(p_purchase_price, 6) then
    return null;
  end if;
  v_result := ceil(p_purchase_price * 200 / (197 * 1000)) * 1000;
  if v_result > 9007199254740991 then
    return null;
  end if;
  return v_result::bigint;
end;
$$;

create or replace function public.complete_quick_checkout_order(
  p_idempotency_key uuid,
  p_items jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_role text;
  v_fingerprint text;
  v_order_id uuid;
  v_existing public.quick_checkout_orders%rowtype;
  v_item jsonb;
  v_product_id uuid;
  v_product_ids uuid[];
  v_group_count integer;
  v_group_sellable boolean;
  v_product_name text;
  v_display_name text;
  v_product_code text;
  v_unit text;
  v_status text;
  v_purchase_price numeric;
  v_minimum_price bigint;
  v_expected_source_product_id uuid;
  v_expected_source_history_id uuid;
  v_latest_source_product_id uuid;
  v_latest_source_history_id uuid;
  v_latest_source_price numeric;
  v_quantity integer;
  v_unit_price bigint;
  v_line_total bigint;
  v_total bigint := 0;
  v_barcode text;
  v_mapping public.quick_checkout_barcode_mappings%rowtype;
  v_mapping_unit text;
begin
  if v_user_id is null then
    raise exception 'AUTHENTICATION_REQUIRED' using errcode = '42501';
  end if;
  select p.role::text into v_role
    from public.profiles p
   where p.id = v_user_id and p.is_active is true;
  if coalesce(v_role, '') not in ('ADMIN', 'STAFF') then
    raise exception 'CHECKOUT_ROLE_REQUIRED' using errcode = '42501';
  end if;
  if p_idempotency_key is null then
    raise exception 'IDEMPOTENCY_KEY_REQUIRED' using errcode = '22023';
  end if;
  if jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) < 1
     or jsonb_array_length(p_items) > 200 then
    raise exception 'INVALID_CHECKOUT_ITEMS' using errcode = '22023';
  end if;

  v_fingerprint := md5(p_items::text);
  insert into public.quick_checkout_orders (idempotency_key, request_fingerprint, created_by)
  values (p_idempotency_key, v_fingerprint, v_user_id)
  on conflict (idempotency_key) do nothing
  returning id into v_order_id;

  if v_order_id is null then
    select * into v_existing
      from public.quick_checkout_orders
     where idempotency_key = p_idempotency_key
     for update;
    if v_existing.created_by <> v_user_id then
      raise exception 'IDEMPOTENCY_KEY_NOT_OWNED' using errcode = '42501';
    end if;
    if v_existing.request_fingerprint <> v_fingerprint then
      raise exception 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_ITEMS' using errcode = '22023';
    end if;
    return jsonb_build_object(
      'status', 'already_completed',
      'order_id', v_existing.id,
      'total_amount_vnd', v_existing.total_amount_vnd,
      'completed_at', v_existing.completed_at
    );
  end if;

  for v_item in select value from jsonb_array_elements(p_items) loop
    begin
      v_product_id := (v_item->>'product_id')::uuid;
      select array_agg(member.product_id::uuid order by member.ordinality)
        into v_product_ids
        from jsonb_array_elements_text(v_item->'product_ids_snapshot') with ordinality
          as member(product_id, ordinality);
      v_display_name := nullif(trim(v_item->>'display_name_snapshot'), '');
      v_quantity := (v_item->>'quantity')::integer;
      v_unit_price := (v_item->>'unit_price_vnd')::bigint;
      v_expected_source_product_id := nullif(v_item->>'purchase_source_product_id', '')::uuid;
      v_expected_source_history_id := nullif(v_item->>'purchase_source_history_id', '')::uuid;
      v_barcode := nullif(v_item->>'barcode', '');
    exception when others then
      raise exception 'INVALID_CHECKOUT_ITEM' using errcode = '22023';
    end;
    if v_quantity not between 1 and 999
       or v_unit_price not between 1 and 9007199254740991
       or v_display_name is null
       or coalesce(cardinality(v_product_ids), 0) not between 1 and 100
       or not (v_product_id = any(v_product_ids)) then
      raise exception 'INVALID_CHECKOUT_ITEM' using errcode = '22023';
    end if;

    select count(distinct p.id)::integer,
           coalesce(bool_and(
             p.id is not null
             and p.status = 'ACTIVE'
             and not exists (
               select 1 from public.quick_checkout_non_sellable_products n
                where n.product_id = p.id
             )
           ), false)
      into v_group_count, v_group_sellable
      from unnest(v_product_ids) as requested(product_id)
      left join public.products p on p.id = requested.product_id;
    if v_group_count <> cardinality(v_product_ids) or not v_group_sellable then
      raise exception 'CHECKOUT_PRODUCT_UNAVAILABLE' using errcode = '23503';
    end if;

    select p.product_name, p.product_code, p.unit, p.status
      into v_product_name, v_product_code, v_unit, v_status
      from public.products p
     where p.id = v_product_id
       and not exists (
         select 1 from public.quick_checkout_non_sellable_products n
          where n.product_id = p.id
       )
     for share;
    if not found or v_status <> 'ACTIVE' then
      raise exception 'CHECKOUT_PRODUCT_UNAVAILABLE' using errcode = '23503';
    end if;

    -- Match the shared priceHistory.js paid-row rule across the logical
    -- product card returned by priceBook.js (not stale is_active_price flags).
    select h.product_id, h.id, h.unit_price_after_vat
      into v_latest_source_product_id, v_latest_source_history_id, v_latest_source_price
      from public.price_history h
     where h.product_id = any(v_product_ids)
       and coalesce(upper(trim(h.row_type::text)), '') <> 'KM'
       and h.unit_price_after_vat > 0
       and h.unit_price_after_vat <= 9007199254740991
       and h.unit_price_after_vat = trunc(h.unit_price_after_vat, 6)
     order by h.import_date desc nulls last, h.created_at desc, h.id desc
     limit 1;
    if not found then
      v_latest_source_product_id := null;
      v_latest_source_history_id := null;
      v_latest_source_price := null;
    end if;
    if v_expected_source_product_id is distinct from v_latest_source_product_id
       or v_expected_source_history_id is distinct from v_latest_source_history_id then
      raise exception 'CHECKOUT_PRICE_BOOK_CHANGED' using errcode = '22023';
    end if;
    v_purchase_price := v_latest_source_price;
    v_minimum_price := public.quick_checkout_minimum_selling_price(v_purchase_price);

    if v_barcode is not null then
      if not public.quick_checkout_is_valid_gtin(v_barcode) then
        raise exception 'INVALID_CHECKOUT_BARCODE' using errcode = '22023';
      end if;
      select * into v_mapping
        from public.quick_checkout_barcode_mappings m
       where m.barcode = v_barcode;
      if not found or not (v_mapping.product_id = any(v_product_ids)) then
        raise exception 'BARCODE_MAPPING_NOT_VERIFIED' using errcode = '23514';
      end if;
      select p.unit into v_mapping_unit from public.products p where p.id = v_mapping.product_id;
      if v_mapping.unit_snapshot <> v_mapping_unit then
        raise exception 'BARCODE_MAPPING_NOT_VERIFIED' using errcode = '23514';
      end if;
    end if;

    v_line_total := v_quantity::bigint * v_unit_price;
    if v_line_total > 9007199254740991 or v_total > 9007199254740991 - v_line_total then
      raise exception 'CHECKOUT_TOTAL_OUT_OF_RANGE' using errcode = '22003';
    end if;
    v_total := v_total + v_line_total;

    insert into public.quick_checkout_order_items (
      order_id, product_id, product_name_snapshot, product_code_snapshot,
      product_ids_snapshot, display_name_snapshot, unit_snapshot, quantity,
      unit_price_vnd, line_total_vnd, purchase_price_snapshot_vnd,
      minimum_price_snapshot_vnd, purchase_source_product_id,
      purchase_source_history_id, below_minimum, barcode
    ) values (
      v_order_id, v_product_id, v_product_name, v_product_code,
      v_product_ids, v_display_name, v_unit, v_quantity,
      v_unit_price, v_line_total, v_purchase_price,
      v_minimum_price, v_latest_source_product_id,
      v_latest_source_history_id,
      v_minimum_price is not null and v_unit_price < v_minimum_price,
      v_barcode
    );
  end loop;

  update public.quick_checkout_orders
     set total_amount_vnd = v_total
   where id = v_order_id;
  return jsonb_build_object(
    'status', 'completed',
    'order_id', v_order_id,
    'total_amount_vnd', v_total,
    'completed_at', now()
  );
end;
$$;

create or replace function public.confirm_quick_checkout_barcode(
  p_barcode text,
  p_product_id uuid,
  p_correction_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_role text;
  v_product_name text;
  v_unit text;
  v_status text;
  v_existing public.quick_checkout_barcode_mappings%rowtype;
  v_inserted text;
  v_reason text := nullif(trim(p_correction_reason), '');
begin
  if v_user_id is null then
    raise exception 'AUTHENTICATION_REQUIRED' using errcode = '42501';
  end if;
  select p.role::text into v_role
    from public.profiles p
   where p.id = v_user_id and p.is_active is true;
  if coalesce(v_role, '') not in ('ADMIN', 'STAFF') then
    raise exception 'CHECKOUT_ROLE_REQUIRED' using errcode = '42501';
  end if;
  if not public.quick_checkout_is_valid_gtin(p_barcode) then
    raise exception 'INVALID_CHECKOUT_BARCODE' using errcode = '22023';
  end if;
  select p.product_name, p.unit, p.status
    into v_product_name, v_unit, v_status
    from public.products p
   where p.id = p_product_id
     and not exists (
       select 1 from public.quick_checkout_non_sellable_products n
        where n.product_id = p.id
     )
   for share;
  if not found or v_status <> 'ACTIVE' then
    raise exception 'CHECKOUT_PRODUCT_UNAVAILABLE' using errcode = '23503';
  end if;

  insert into public.quick_checkout_barcode_mappings (
    barcode, product_id, product_name_snapshot, unit_snapshot, verified_by
  ) values (p_barcode, p_product_id, v_product_name, v_unit, v_user_id)
  on conflict (barcode) do nothing
  returning barcode into v_inserted;
  if v_inserted is not null then
    insert into public.quick_checkout_barcode_mapping_events (
      barcode, action, new_product_id, changed_by
    ) values (p_barcode, 'created', p_product_id, v_user_id);
    return jsonb_build_object('status', 'created', 'barcode', p_barcode, 'product_id', p_product_id);
  end if;

  select * into v_existing
    from public.quick_checkout_barcode_mappings m
   where m.barcode = p_barcode
   for update;
  if v_existing.product_id = p_product_id and v_existing.unit_snapshot = v_unit then
    return jsonb_build_object('status', 'already_verified', 'barcode', p_barcode, 'product_id', p_product_id);
  end if;
  if v_role <> 'ADMIN' or length(coalesce(v_reason, '')) < 8 then
    raise exception 'BARCODE_MAPPING_CONFLICT_REQUIRES_ADMIN_REASON' using errcode = '42501';
  end if;

  update public.quick_checkout_barcode_mappings
     set product_id = p_product_id,
         product_name_snapshot = v_product_name,
         unit_snapshot = v_unit,
         verified_by = v_user_id,
         verified_at = now(),
         updated_at = now()
   where barcode = p_barcode;
  insert into public.quick_checkout_barcode_mapping_events (
    barcode, action, old_product_id, new_product_id, changed_by, reason
  ) values (p_barcode, 'corrected', v_existing.product_id, p_product_id, v_user_id, v_reason);
  return jsonb_build_object('status', 'corrected', 'barcode', p_barcode, 'product_id', p_product_id);
end;
$$;

revoke all on function public.quick_checkout_is_valid_gtin(text) from public, anon;
revoke all on function public.quick_checkout_minimum_selling_price(numeric) from public, anon;
revoke all on function public.complete_quick_checkout_order(uuid, jsonb) from public, anon;
revoke all on function public.confirm_quick_checkout_barcode(text, uuid, text) from public, anon;
grant execute on function public.quick_checkout_is_valid_gtin(text) to authenticated;
grant execute on function public.quick_checkout_minimum_selling_price(numeric) to authenticated;
grant execute on function public.complete_quick_checkout_order(uuid, jsonb) to authenticated;
grant execute on function public.confirm_quick_checkout_barcode(text, uuid, text) to authenticated;

comment on table public.quick_checkout_orders is
  'Itemised internal Quick Checkout receipts; deliberately separate from S1A revenue and legal tax invoices.';
comment on table public.quick_checkout_barcode_mappings is
  'Retail GTIN barcode to existing product UUID mappings; created only after an authenticated operator confirms identity.';
comment on table public.quick_checkout_order_items is
  'Internal receipt lines keep the shared price-book group, display and latest paid purchase source snapshots.';

commit;
notify pgrst, 'reload schema';
