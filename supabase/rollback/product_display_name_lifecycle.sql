-- Rollback for 20261206090000_product_display_name_lifecycle.sql
-- Restores the previous save_invoice (no display-name handling) and removes
-- the metadata column. display_name values themselves are kept.
-- p_invoice: {invoice_type, serial_number, invoice_number, issue_date (YYYY-MM-DD),
--             total_amount, notes, image_url, company_name, tax_code}
-- p_lines:   [{product_id | new_product_key + new_product{product_name, unit, product_code, group_key},
--              quantity, unit_price_after_vat, row_type, suggested_retail_price}]
-- Returns {status: 'DUPLICATE', duplicate} without writing anything, or
--         {status: 'SAVED', invoice_id, supplier_id, line_count, products_created}.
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
        INSERT INTO public.products (product_name, unit, product_code, group_key, status, first_seen_date)
        VALUES (
          trim(v_line#>>'{new_product,product_name}'),
          trim(v_line#>>'{new_product,unit}'),
          nullif(trim(v_line#>>'{new_product,product_code}'), ''),
          coalesce(nullif(v_line#>>'{new_product,group_key}', ''), 'Hàng hóa tổng hợp'),
          'ACTIVE',
          v_date
        )
        RETURNING id INTO v_product_id;
        v_new_keys := v_new_keys || jsonb_build_object(v_key, v_product_id);
        v_created := v_created + 1;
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
    'products_created', v_created
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.save_invoice(jsonb, jsonb, boolean) TO authenticated;
DROP FUNCTION IF EXISTS public.clean_display_name(text);
ALTER TABLE public.products DROP CONSTRAINT IF EXISTS products_display_name_source_check;
ALTER TABLE public.products DROP COLUMN IF EXISTS display_name_source;
