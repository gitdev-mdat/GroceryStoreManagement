-- Safe application rollback for Quick Checkout.
-- Run only after disabling the Quick Checkout route/client code
-- (revert the release merge on main and let Vercel redeploy).
-- This revokes new writes while preserving all completed orders, barcode
-- mappings, selling prices and their event history. Never DROP or DELETE
-- these tables once real transactions exist.
begin;
revoke execute on function public.complete_quick_checkout_order(uuid, jsonb) from authenticated;
revoke execute on function public.confirm_quick_checkout_barcode(text, uuid, text) from authenticated;
do $$
begin
  if to_regprocedure('public.set_quick_checkout_selling_price(uuid, bigint)') is not null then
    revoke execute on function public.set_quick_checkout_selling_price(uuid, bigint) from authenticated;
  end if;
end $$;
commit;
