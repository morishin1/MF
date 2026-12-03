-- The contract belongs to the phone line, independent of the assignee or device model.
-- Keep invoice-month observations separate from verified start and end dates.
alter table public.gw_assets
  add column if not exists phone_contract jsonb
  check (phone_contract is null or (kind = 'phone' and jsonb_typeof(phone_contract) = 'object'));

notify pgrst, 'reload schema';
