-- Reconcile schema drift: production already has `invoices.image_url` and the
-- `invoice-images` storage bucket/policies, but no migration created them, so a
-- fresh database built from this folder could not save or list invoices.
-- Every statement is idempotent and is a no-op on the current production DB.
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS image_url text;

INSERT INTO storage.buckets (id, name, public)
VALUES ('invoice-images', 'invoice-images', true)
ON CONFLICT (id) DO NOTHING;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Allow public read') THEN
    CREATE POLICY "Allow public read" ON storage.objects FOR SELECT USING (bucket_id = 'invoice-images');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Allow public uploads') THEN
    CREATE POLICY "Allow public uploads" ON storage.objects FOR INSERT WITH CHECK (bucket_id = 'invoice-images');
  END IF;
END;
$$;
