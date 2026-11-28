-- S1A daily revenue integrity (additive, safe to re-run).
--
-- 1. Business rule "one calendar day = one daily revenue row" is enforced by a
--    unique index on sales_tickets(sale_date). The migration refuses to run if
--    existing rows already violate it, so historical data is never merged or
--    deleted automatically. (Checked 2026-11-28: production has no duplicates.)
-- 2. Closed accounting periods (closed_periods.period_month = 'YYYY-MM') are
--    enforced in the database, not only in the browser: inserting, updating or
--    deleting revenue for a closed month raises an error.

DO $$
DECLARE
  duplicate_days text;
BEGIN
  SELECT string_agg(sale_date::text, ', ' ORDER BY sale_date)
    INTO duplicate_days
  FROM (
    SELECT sale_date FROM public.sales_tickets
    WHERE sale_date IS NOT NULL
    GROUP BY sale_date HAVING count(*) > 1
  ) d;

  IF duplicate_days IS NOT NULL THEN
    RAISE EXCEPTION 'sales_tickets has more than one row for: %. Resolve these days manually before applying this migration.', duplicate_days;
  END IF;
END;
$$;

CREATE UNIQUE INDEX IF NOT EXISTS sales_tickets_sale_date_key
  ON public.sales_tickets (sale_date);

-- sale_date is the natural key; make it required when no legacy row is missing it.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.sales_tickets WHERE sale_date IS NULL) THEN
    ALTER TABLE public.sales_tickets ALTER COLUMN sale_date SET NOT NULL;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_sales_ticket_closed_period()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  checked_month text;
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') AND OLD.sale_date IS NOT NULL THEN
    checked_month := to_char(OLD.sale_date, 'YYYY-MM');
    IF EXISTS (SELECT 1 FROM public.closed_periods WHERE period_month = checked_month) THEN
      RAISE EXCEPTION 'PERIOD_CLOSED:%', checked_month
        USING HINT = 'Kỳ kế toán đã chốt sổ, không thể sửa hoặc xóa doanh thu.';
    END IF;
  END IF;

  IF TG_OP IN ('INSERT', 'UPDATE') AND NEW.sale_date IS NOT NULL THEN
    checked_month := to_char(NEW.sale_date, 'YYYY-MM');
    IF EXISTS (SELECT 1 FROM public.closed_periods WHERE period_month = checked_month) THEN
      RAISE EXCEPTION 'PERIOD_CLOSED:%', checked_month
        USING HINT = 'Kỳ kế toán đã chốt sổ, không thể ghi doanh thu.';
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS sales_tickets_closed_period_guard ON public.sales_tickets;
CREATE TRIGGER sales_tickets_closed_period_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.sales_tickets
  FOR EACH ROW EXECUTE FUNCTION public.guard_sales_ticket_closed_period();
