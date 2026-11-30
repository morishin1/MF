alter table public.gw_office_contract_cases
  add column archived_at timestamptz,
  add column archived_by uuid,
  add column legalsign_office_url text check (legalsign_office_url is null or (length(legalsign_office_url) <= 2000 and legalsign_office_url like 'https://%')),
  add column legalsign_signer_url text check (legalsign_signer_url is null or (length(legalsign_signer_url) <= 2000 and legalsign_signer_url like 'https://%')),
  add check ((archived_at is null) = (archived_by is null)),
  add check (legalsign_signer_url is null or (state = 'sent' and employee_id is not null and archived_at is null));
notify pgrst, 'reload schema';
