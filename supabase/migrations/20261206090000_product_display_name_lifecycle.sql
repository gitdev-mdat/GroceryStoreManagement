-- Product display names become part of the invoice lifecycle.
--
-- products.product_name stays the canonical supplier name used for identity
-- and OCR matching; products.display_name is the friendly Vietnamese name.
-- This migration lets save_invoice persist a validated display name in the
-- same transaction as the invoice, and records who set each name so that a
-- name a person typed is never overwritten automatically.
--
-- Additive and backward compatible:
--   * one nullable column (existing rows keep NULL = set before this release;
--     any non-empty display_name is already protected because automatic
--     filling only happens while display_name is empty);
--   * save_invoice keeps its signature, duplicate handling, price logic and
--     return fields; it only reads the new optional display_name keys;
--   * older app builds that do not send the keys behave exactly as before.
-- Rollback: supabase/rollback/product_display_name_lifecycle.sql

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS display_name_source text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'products_display_name_source_check') THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_display_name_source_check
      CHECK (display_name_source IS NULL OR display_name_source IN ('AUTO', 'CATALOG', 'MANUAL'));
  END IF;
END $$;

COMMENT ON COLUMN public.products.display_name_source IS
  'Who set display_name: AUTO (invoice OCR candidate, validated), CATALOG (reviewed cleanup manifest), MANUAL (typed or cleared by a person; never overwritten automatically). NULL = set before 2026-12.';

-- Trimmed, single-spaced, at most 120 characters; empty -> NULL.
CREATE OR REPLACE FUNCTION public.clean_display_name(p_value text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE
    WHEN p_value IS NULL THEN NULL
    WHEN length(regexp_replace(trim(p_value), '\s+', ' ', 'g')) BETWEEN 1 AND 120
      THEN regexp_replace(trim(p_value), '\s+', ' ', 'g')
    ELSE NULL
  END;
$$;

-- p_invoice: {invoice_type, serial_number, invoice_number, issue_date (YYYY-MM-DD),
--             total_amount, notes, image_url, company_name, tax_code}
-- p_lines:   [{product_id | new_product_key + new_product{product_name, unit, product_code, group_key,
--                                                          display_name, display_name_source},
--              display_name, display_name_source,   -- optional, existing product only
--              quantity, unit_price_after_vat, row_type, suggested_retail_price}]
-- Returns {status: 'DUPLICATE', duplicate} without writing anything, or
--         {status: 'SAVED', invoice_id, supplier_id, line_count, products_created, display_names_set}.
CREATE OR REPLACE FUNCTION public.save_invoice(
  p_invoice jsonb,
  p_lines jsonb DEFAULT '[]'::jsonb,
  p_allow_duplicate boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_type text := upper(coalesce(nullif(trim(p_invoice->>'invoice_type'), ''), 'VAT'));
  v_number text := nullif(trim(p_invoice->>'invoice_number'), '');
  v_serial text := nullif(trim(p_invoice->>'serial_number'), '');
  v_tax_code text := nullif(trim(p_invoice->>'tax_code'), '');
  v_company text := nullif(trim(p_invoice->>'company_name'), '');
  v_date date;
  v_total numeric;
  v_supplier_id uuid;
  v_invoice_id uuid;
  v_dup record;
  v_line jsonb;
  v_product_id uuid;
  v_new_keys jsonb := '{}'::jsonb;
  v_key text;
  v_row_type text;
  v_price numeric;
  v_products uuid[] := '{}';
  v_created int := 0;
  v_count int := 0;
  v_display text;
  v_display_source text;
  v_names_set int := 0;
  v_rows int;
BEGIN
  IF v_type NOT IN ('VAT', 'RETAIL') THEN
    RAISE EXCEPTION 'INVALID_INVOICE_TYPE';
  END IF;
  IF coalesce(p_invoice->>'issue_date', '') !~ '^\d{4}-\d{2}-\d{2}$' THEN
    RAISE EXCEPTION 'INVALID_ISSUE_DATE:%', coalesce(p_invoice->>'issue_date', '');
  END IF;
  v_date := (p_invoice->>'issue_date')::date;
  v_total := coalesce(nullif(p_invoice->>'total_amount', '')::numeric, 0);
  IF v_total < 0 THEN
    RAISE EXCEPTION 'INVALID_TOTAL_AMOUNT';
  END IF;
  IF jsonb_typeof(coalesce(p_lines, '[]'::jsonb)) <> 'array' THEN
    RAISE EXCEPTION 'INVALID_LINES';
  END IF;

  IF NOT p_allow_duplicate AND v_number IS NOT NULL THEN
    SELECT id, invoice_number, total_amount, issue_date
      INTO v_dup
    FROM public.invoices
    WHERE invoice_number = v_number AND total_amount = v_total
    ORDER BY created_at DESC
    LIMIT 1;
    IF FOUND THEN
      RETURN jsonb_build_object(
        'status', 'DUPLICATE',
        'duplicate', jsonb_build_object(
          'id', v_dup.id,
          'invoice_number', v_dup.invoice_number,
          'total_amount', v_dup.total_amount,
          'issue_date', v_dup.issue_date
        )
      );
    END IF;
  END IF;

  IF v_type = 'VAT' AND v_tax_code IS NOT NULL THEN
    SELECT id INTO v_supplier_id FROM public.suppliers WHERE tax_code = v_tax_code LIMIT 1;
    IF v_supplier_id IS NULL THEN
      INSERT INTO public.suppliers (tax_code, company_name)
      VALUES (v_tax_code, coalesce(v_company, v_tax_code))
      ON CONFLICT (tax_code) DO UPDATE SET tax_code = EXCLUDED.tax_code
      RETURNING id INTO v_supplier_id;
    END IF;
  END IF;

  INSERT INTO public.invoices (
    invoice_type, serial_number, invoice_number, issue_date, total_amount,
    notes, supplier_id, image_url, created_by
  ) VALUES (
    v_type, v_serial, v_number, v_date, v_total,
    nullif(trim(p_invoice->>'notes'), ''), v_supplier_id,
    nullif(trim(p_invoice->>'image_url'), ''), auth.uid()
  )
  RETURNING id INTO v_invoice_id;

  FOR v_line IN SELECT * FROM jsonb_array_elements(coalesce(p_lines, '[]'::jsonb))
  LOOP
    v_product_id := nullif(v_line->>'product_id', '')::uuid;

    IF v_product_id IS NULL THEN
      v_key := coalesce(nullif(v_line->>'new_product_key', ''), md5(v_line::text));
      IF v_new_keys ? v_key THEN
        v_product_id := (v_new_keys->>v_key)::uuid;
      ELSE
        IF coalesce(trim(v_line#>>'{new_product,product_name}'), '') = ''
           OR coalesce(trim(v_line#>>'{new_product,unit}'), '') = '' THEN
          RAISE EXCEPTION 'INVALID_NEW_PRODUCT';
        END IF;
        v_display := public.clean_display_name(v_line#>>'{new_product,display_name}');
        v_display_source := CASE WHEN v_display IS NULL THEN NULL
          WHEN upper(coalesce(v_line#>>'{new_product,display_name_source}', '')) = 'MANUAL' THEN 'MANUAL'
          ELSE 'AUTO' END;
        INSERT INTO public.products (product_name, unit, product_code, group_key, status, first_seen_date, display_name, display_name_source)
        VALUES (
          trim(v_line#>>'{new_product,product_name}'),
          trim(v_line#>>'{new_product,unit}'),
          nullif(trim(v_line#>>'{new_product,product_code}'), ''),
          coalesce(nullif(v_line#>>'{new_product,group_key}', ''), 'Hàng hóa tổng hợp'),
          'ACTIVE',
          v_date,
          v_display,
          v_display_source
        )
        RETURNING id INTO v_product_id;
        IF v_display IS NOT NULL THEN
          v_names_set := v_names_set + 1;
        END IF;
        v_new_keys := v_new_keys || jsonb_build_object(v_key, v_product_id);
        v_created := v_created + 1;
      END IF;
    END IF;

    -- Existing product without a display name: fill it once, only while it is
    -- still empty and was never set or cleared by a person (compare-and-set
    -- inside this transaction). A name already shown is never replaced here.
    IF nullif(v_line->>'product_id', '') IS NOT NULL THEN
      v_display := public.clean_display_name(v_line->>'display_name');
      IF v_display IS NOT NULL THEN
        UPDATE public.products
        SET display_name = v_display,
            display_name_source = CASE WHEN upper(coalesce(v_line->>'display_name_source', '')) = 'MANUAL' THEN 'MANUAL' ELSE 'AUTO' END
        WHERE id = v_product_id
          AND nullif(trim(display_name), '') IS NULL
          AND display_name_source IS DISTINCT FROM 'MANUAL';
        GET DIAGNOSTICS v_rows = ROW_COUNT;
        v_names_set := v_names_set + v_rows;
      END IF;
    END IF;

    v_price := coalesce(nullif(v_line->>'unit_price_after_vat', '')::numeric, 0);
    v_row_type := upper(coalesce(nullif(trim(v_line->>'row_type'), ''), CASE WHEN v_price = 0 THEN 'KM' ELSE 'MUA' END));
    IF v_row_type NOT IN ('MUA', 'KM') THEN
      v_row_type := CASE WHEN v_price = 0 THEN 'KM' ELSE 'MUA' END;
    END IF;

    INSERT INTO public.price_history (
      product_id, invoice_id, import_date, unit_price_after_vat, quantity,
      row_type, suggested_retail_price, is_active_price
    ) VALUES (
      v_product_id, v_invoice_id, v_date, v_price,
      coalesce(nullif(v_line->>'quantity', '')::numeric, 0),
      v_row_type,
      nullif(v_line->>'suggested_retail_price', '')::numeric,
      false
    );

    v_products := array_append(v_products, v_product_id);
    v_count := v_count + 1;
  END LOOP;

  IF array_length(v_products, 1) > 0 THEN
    PERFORM public.refresh_active_prices(v_products);
  END IF;

  RETURN jsonb_build_object(
    'status', 'SAVED',
    'invoice_id', v_invoice_id,
    'supplier_id', v_supplier_id,
    'line_count', v_count,
    'products_created', v_created,
    'display_names_set', v_names_set
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.clean_display_name(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_invoice(jsonb, jsonb, boolean) TO authenticated;
