alter table public.gw_office_contract_cases
  add column hr_applicant_id uuid,
  add column hr_agreed_at timestamptz,
  add column hr_document_id uuid,
  add constraint office_contract_hr_origin check (
    num_nonnulls(hr_applicant_id,hr_agreed_at,hr_document_id) in (0,3)
  ),
  add unique (tenant_id,hr_applicant_id);

-- A receipt, an offer acceptance, and a manual pipeline move are separate events.
create view public.gw_office_hr_contract_agreements with (security_invoker=true) as
select distinct on (a.tenant_id,a.id)
  a.tenant_id, a.id as applicant_id, left(btrim(a.name),120) as party_name,
  e.id as employee_id, s.document_id, s.agreed_at, s.starts_on, s.ends_on, s.needs_signature,
  case when s.offer_type in ('spot','contractor') then 'contractor'
       when s.offer_type='part_time' then 'parttime' else 'onboarding' end as category,
  case when s.offer_type in ('spot','contractor') then '業務委託契約書'
       when s.offer_type='trial_2weeks' then '2週間トライアルの雇用契約書'
       when s.offer_type='part_time' then 'パート・アルバイトの雇用契約書' else '入社時の雇用契約書' end as title
from (
  select f.tenant_id,f.applicant_id,d.id as document_id,d.responded_at as agreed_at,
         null::text as offer_type,null::date as starts_on,null::date as ends_on,true as needs_signature
  from public.gw_hr_pdf_docs d
  join public.gw_hr_pdf_flows f on f.tenant_id=d.tenant_id and f.id=d.flow_id and f.terms_doc_id=d.id
  where d.kind='terms' and d.response_mode='contract_agree' and d.response_action='contract_agree'
    and d.responded_at is not null and d.delivery_state='sent' and d.superseded_at is null and d.revoked_at is null
    and f.phase not in ('declined','cancelled')
  union all
  select o.tenant_id,o.applicant_id,o.id,o.accepted_at,o.offer_type,o.join_date,
         case when o.join_date is null or o.contract_end_date>=o.join_date then o.contract_end_date end,
         coalesce(o.formal_contract_required,true)
  from public.gw_hr_offers o
  -- This is the checkbox text recorded by the versioned HR conditions endpoint.
  where o.accepted_at is not null and btrim(o.accept_text)='上記の条件通知書の内容を確認し、この条件に同意します'
    and o.sent_at is not null and o.declined_at is null and o.revoked_at is null
    and o.offer_type in ('executive_employee','trial_2weeks','part_time','contractor','spot')
) fact
join public.gw_hr_applicants a on a.tenant_id=fact.tenant_id and a.id=fact.applicant_id
cross join lateral (select fact.document_id,fact.agreed_at,fact.starts_on,fact.ends_on,fact.needs_signature,
                          coalesce(fact.offer_type,a.offer_type) as offer_type) s
left join public.gw_employees e on e.tenant_id=a.tenant_id and e.id=a.employee_id
where btrim(a.name)<>'' and s.offer_type in ('executive_employee','trial_2weeks','part_time','contractor','spot')
order by a.tenant_id,a.id,s.agreed_at desc,s.document_id;
revoke all on public.gw_office_hr_contract_agreements from public,anon,authenticated;
grant select on public.gw_office_hr_contract_agreements to service_role;

-- Shared by historical catch-up and the consent transaction. The HR identity
-- remains present on archived rows, so a replay cannot restore a deleted case.
create function public.gw_office_sync_hr_contracts(p_tenant uuid,p_applicant uuid default null)
returns integer language plpgsql security invoker set search_path='' as $$
declare
  s record;
  existing public.gw_office_contract_cases;
  candidates uuid[];
  added integer := 0;
begin
  for s in select * from public.gw_office_hr_contract_agreements
    where tenant_id=p_tenant and (p_applicant is null or applicant_id=p_applicant)
    order by applicant_id
  loop
    perform pg_advisory_xact_lock(hashtextextended(s.applicant_id::text,0));
    select * into existing from public.gw_office_contract_cases
      where tenant_id=p_tenant and hr_applicant_id=s.applicant_id for update;
    if existing.id is null and s.employee_id is not null then
      -- Adopt only one open intake for the same verified employee and procedure.
      -- Names, external addresses, and other contracts are never identity keys.
      select array_agg(c.id) into candidates from public.gw_office_contract_cases c
        where c.tenant_id=p_tenant and c.employee_id=s.employee_id and c.category=s.category
          and c.hr_applicant_id is null and c.archived_at is null and c.state in ('new','checking')
          and (c.period_from is null or c.period_from=s.starts_on);
      if cardinality(candidates)=1 then
        select * into existing from public.gw_office_contract_cases
          where id=candidates[1] and tenant_id=p_tenant and employee_id=s.employee_id and category=s.category
            and hr_applicant_id is null and archived_at is null and state in ('new','checking')
            and (period_from is null or period_from=s.starts_on) for update;
      end if;
    end if;
    if existing.id is null then
      insert into public.gw_office_contract_cases
        (tenant_id,party_id,employee_id,party_name,category,title,state,needs_signature,period_from,period_to,
         hr_applicant_id,hr_document_id,hr_agreed_at)
      values (p_tenant,coalesce(s.employee_id,s.applicant_id),s.employee_id,s.party_name,s.category,s.title,'new',
              s.needs_signature,s.starts_on,s.ends_on,s.applicant_id,s.document_id,s.agreed_at);
      added:=added+1;
    elsif existing.hr_applicant_id is null or existing.hr_agreed_at<s.agreed_at
       or (existing.employee_id is null and s.employee_id is not null) then
      update public.gw_office_contract_cases set hr_applicant_id=s.applicant_id,
        hr_document_id=case when hr_agreed_at is null or hr_agreed_at<=s.agreed_at then s.document_id else hr_document_id end,
        hr_agreed_at=greatest(hr_agreed_at,s.agreed_at),employee_id=coalesce(employee_id,s.employee_id),
        revision=revision+1,updated_at=now() where tenant_id=p_tenant and id=existing.id;
    end if;
  end loop;
  return added;
end $$;
revoke all on function public.gw_office_sync_hr_contracts(uuid,uuid) from public,anon,authenticated;
grant execute on function public.gw_office_sync_hr_contracts(uuid,uuid) to service_role;

-- Release triggers run in the HR transaction. Preview reads HR without
-- attaching triggers to the shared HR tables.
create function public.gw_office_hr_agreement_changed() returns trigger
language plpgsql security invoker set search_path='' as $$
declare applicant uuid;
begin
  if tg_table_name='gw_hr_pdf_docs' then
    select applicant_id into applicant from public.gw_hr_pdf_flows
      where tenant_id=new.tenant_id and id=new.flow_id and terms_doc_id=new.id;
  elsif tg_table_name='gw_hr_offers' then
    applicant:=new.applicant_id;
  else
    applicant:=new.id;
  end if;
  if applicant is not null then perform public.gw_office_sync_hr_contracts(new.tenant_id,applicant); end if;
  return null;
end $$;
revoke all on function public.gw_office_hr_agreement_changed() from public,anon,authenticated;
grant execute on function public.gw_office_hr_agreement_changed() to service_role;
create trigger office_contract_pdf_agreed after insert or update of responded_at,response_action on public.gw_hr_pdf_docs
for each row when (new.kind='terms' and new.response_action='contract_agree' and new.responded_at is not null)
execute function public.gw_office_hr_agreement_changed();
create trigger office_contract_offer_agreed after insert or update of accepted_at,accept_text on public.gw_hr_offers
for each row when (new.accepted_at is not null and new.accept_text is not null)
execute function public.gw_office_hr_agreement_changed();
create trigger office_contract_employee_linked after update of employee_id on public.gw_hr_applicants
for each row when (old.employee_id is distinct from new.employee_id and new.employee_id is not null)
execute function public.gw_office_hr_agreement_changed();

select public.gw_office_sync_hr_contracts(tenant_id) from (select distinct tenant_id from public.gw_office_hr_contract_agreements) tenants_with_consent;
notify pgrst,'reload schema';
