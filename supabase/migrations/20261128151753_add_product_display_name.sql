ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS display_name text;

COMMENT ON COLUMN public.products.display_name IS
  'Optional human-friendly display label. product_name remains the canonical OCR identity.';
