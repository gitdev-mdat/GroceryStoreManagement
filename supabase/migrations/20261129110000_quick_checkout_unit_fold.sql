-- Quick Checkout: compare selling units without Vietnamese diacritics.
-- Additive follow-up to 20261129100000_quick_checkout_release_fixes.sql.
-- The verified group of "KINH đô bánh bông LAN bơ NHO" stores its unit as
-- both "Cái" and "CAI"; the app (productResolver.normalizeUnitKey) treats
-- them as one unit, so the server check must too. Nothing is dropped,
-- rewritten or deleted; only the RPC body changes.

begin;

create or replace function public.quick_checkout_unit_key(p_unit text)
returns text
language sql
immutable
set search_path = pg_catalog
as $$
  select regexp_replace(
    translate(
      lower(normalize(trim(coalesce(p_unit, '')), NFC)),
      'àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ',
      'aaaaaaaaaaaaaaaaaeeeeeeeeeeeiiiiiooooooooooooooooouuuuuuuuuuuyyyyyd'
    ),
    '\s+', ' ', 'g'
  )
$$;

revoke all on function public.quick_checkout_unit_key(text) from public, anon;
grant execute on function public.quick_checkout_unit_key(text) to authenticated;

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
  v_unit_count integer;
  v_group_key_count integer;
  v_all_registered boolean;
  v_cost_changed jsonb := '[]'::jsonb;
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

    -- A line may carry several product UUIDs only when they are members of
    -- one verified logical group (quick_checkout_product_groups, generated
    -- from src/data/verifiedProductGroups.js) with the same selling unit,
    -- compared the way productResolver.normalizeUnitKey does ("Cái" = "CAI").
    select count(distinct p.id)::integer,
           coalesce(bool_and(
             p.id is not null
             and p.status = 'ACTIVE'
             and not exists (
               select 1 from public.quick_checkout_non_sellable_products n
                where n.product_id = p.id
             )
           ), false),
           count(distinct public.quick_checkout_unit_key(p.unit))::integer,
           count(distinct coalesce(g.group_key, p.id))::integer,
           bool_and(g.group_key is not null)
      into v_group_count, v_group_sellable, v_unit_count, v_group_key_count, v_all_registered
      from unnest(v_product_ids) as requested(product_id)
      left join public.products p on p.id = requested.product_id
      left join public.quick_checkout_product_groups g on g.product_id = requested.product_id;
    if v_group_count <> cardinality(v_product_ids) or not v_group_sellable then
      raise exception 'CHECKOUT_PRODUCT_UNAVAILABLE' using errcode = '23503';
    end if;
    if cardinality(v_product_ids) > 1
       and (not v_all_registered or v_group_key_count <> 1 or v_unit_count <> 1) then
      raise exception 'CHECKOUT_PRODUCT_GROUP_NOT_VERIFIED' using errcode = '22023';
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
    -- A purchase invoice saved while the customer waits must not block the
    -- sale: the agreed selling price stands, the receipt records the newest
    -- paid cost, and the app is told which lines moved so it can refresh.
    if v_expected_source_product_id is distinct from v_latest_source_product_id
       or v_expected_source_history_id is distinct from v_latest_source_history_id then
      v_cost_changed := v_cost_changed || to_jsonb(v_product_id::text);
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
    'completed_at', now(),
    'cost_changed_product_ids', v_cost_changed
  );
end;
$$;

revoke all on function public.complete_quick_checkout_order(uuid, jsonb) from public, anon;
grant execute on function public.complete_quick_checkout_order(uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';

commit;
