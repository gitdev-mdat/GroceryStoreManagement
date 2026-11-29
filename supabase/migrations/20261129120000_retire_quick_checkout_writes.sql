-- Quick Checkout (cart, orders, barcode mapping, operator selling prices) was
-- withdrawn: the owner only needs photo-based price lookup in Tra cứu giá.
-- This migration is NOT destructive. It only stops new writes through the
-- retired RPCs; every table, row, function and event history is kept.
-- At the time of writing production holds 0 orders, 0 barcode mappings and
-- 0 saved selling prices.
--
-- Deprecated objects kept on purpose (do not drop while any row may exist):
--   tables  quick_checkout_orders, quick_checkout_order_items,
--           quick_checkout_barcode_mappings, quick_checkout_barcode_mapping_events,
--           quick_checkout_selling_prices, quick_checkout_selling_price_events,
--           quick_checkout_non_sellable_products, quick_checkout_product_groups
--   funcs   complete_quick_checkout_order, confirm_quick_checkout_barcode,
--           set_quick_checkout_selling_price (execute revoked below),
--           quick_checkout_is_valid_gtin, quick_checkout_minimum_selling_price,
--           quick_checkout_unit_key (pure helpers, harmless)
-- To re-enable a write path later, grant execute back to authenticated.

begin;

revoke execute on function public.complete_quick_checkout_order(uuid, jsonb) from public, anon, authenticated;
revoke execute on function public.confirm_quick_checkout_barcode(text, uuid, text) from public, anon, authenticated;
revoke execute on function public.set_quick_checkout_selling_price(uuid, bigint) from public, anon, authenticated;

comment on function public.complete_quick_checkout_order(uuid, jsonb) is
  'Retired 2026-11-29 with Quick Checkout; execute revoked. Kept for history.';
comment on function public.confirm_quick_checkout_barcode(text, uuid, text) is
  'Retired 2026-11-29 with Quick Checkout; execute revoked. Kept for history.';
comment on function public.set_quick_checkout_selling_price(uuid, bigint) is
  'Retired 2026-11-29 with Quick Checkout; execute revoked. Kept for history.';
comment on table public.quick_checkout_orders is
  'Retired Quick Checkout receipts (read-only history). Separate from S1A revenue and tax invoices.';

notify pgrst, 'reload schema';

commit;
