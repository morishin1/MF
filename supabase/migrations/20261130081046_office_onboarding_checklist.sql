-- Staff record progress only. Completed forms stay in the employee's restricted Drive folder.
alter table public.gw_office_contract_cases
  add column if not exists onboarding_checks jsonb not null default '{}' check (jsonb_typeof(onboarding_checks) = 'object');
alter table if exists public.gw_office_contract_cases_preview
  add column if not exists onboarding_checks jsonb not null default '{}' check (jsonb_typeof(onboarding_checks) = 'object');

-- Original, blank PDFs are installed privately per tenant. Never store personal submissions here.
create table public.gw_office_onboarding_templates (
  tenant_id uuid not null references public.tenants(id),
  form_key text not null check (form_key in ('nda','privacy','guarantor','number','bank')),
  pdf bytea not null check (octet_length(pdf) between 5 and 1048576 and substring(pdf from 1 for 5) = decode('255044462d','hex')),
  primary key (tenant_id, form_key)
);
alter table public.gw_office_onboarding_templates enable row level security;
revoke all on public.gw_office_onboarding_templates from public, anon, authenticated;
grant select on public.gw_office_onboarding_templates to service_role;
notify pgrst, 'reload schema';
