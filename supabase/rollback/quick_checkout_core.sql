-- Safe application rollback for Quick Checkout.
-- Run only after disabling the Quick Checkout route/client code.
-- This revokes new writes while preserving all completed order and barcode
-- history. Do not DROP these tables if any completed transactions exist.
begin;
revoke execute on function public.complete_quick_checkout_order(uuid, jsonb) from authenticated;
revoke execute on function public.confirm_quick_checkout_barcode(text, uuid, text) from authenticated;
commit;
