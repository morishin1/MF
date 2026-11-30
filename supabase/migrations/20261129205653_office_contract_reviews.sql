-- Office follow-up notes are separate from employment terms and signature evidence.
create table if not exists public.gw_office_contract_reviews (
  employee_id uuid primary key references public.gw_employees(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  queue text not null check (queue in ('priority', 'verify')),
  context text not null default '' check (char_length(context) <= 300),
  next_action text not null check (char_length(trim(next_action)) between 1 and 300),
  follow_up_on date,
  completed_at timestamptz,
  updated_by uuid references auth.users(id) on delete set null,
  revision integer not null default 1 check (revision > 0)
);
alter table public.gw_office_contract_reviews enable row level security;
revoke all on public.gw_office_contract_reviews from public, anon, authenticated;
grant select, insert, update on public.gw_office_contract_reviews to service_role;

-- One row per eligible employee. The count and the clickable list use the same bucket.
create or replace view public.gw_office_contract_review_roster with (security_invoker = true) as
with roster as (
  select e.tenant_id, e.id as employee_id, e.display_name,
         (now() at time zone 'Asia/Tokyo')::date as today,
         r.queue, r.context, r.next_action, r.follow_up_on, r.completed_at, coalesce(r.revision, 0) as revision,
         case when c.fixed_term is distinct from false and not exists (
           select 1 from public.gw_contract_milestones m
           where m.tenant_id = e.tenant_id and m.employee_id = e.id and m.contract_id = c.id
             and m.kind in ('renewal_decision','contract_end') and m.decision = 'end' and m.dismissed_at is null
         ) then c.period_to end as period_to,
         f.step, f.source_id, f.check_on
  from public.gw_employees e
  left join public.gw_office_contract_reviews r on r.tenant_id = e.tenant_id and r.employee_id = e.id
  left join lateral (
    select k.id, k.period_to, k.fixed_term, k.contract_type, k.confirmed_at, k.created_at
    from public.gw_contracts k
    where k.tenant_id = e.tenant_id and k.employee_id = e.id and k.status = 'active'
    order by k.period_from desc nulls last, k.confirmed_at desc nulls last, k.created_at desc, k.id
    limit 1
  ) c on true
  left join lateral (
    select w.step, w.source_id, w.check_on
    from (
      select case o.status when 'uploaded' then 'send' else 'prepare' end as step,
             o.id as source_id, o.contract_id, o.created_at,
             case o.status when 'uploaded' then (coalesce(o.uploaded_at, o.created_at) at time zone 'Asia/Tokyo')::date + 7
               else coalesce(o.due_on, (o.requested_at at time zone 'Asia/Tokyo')::date + 7) end as check_on
      from public.gw_doc_orders o
      where o.tenant_id = e.tenant_id and o.employee_id = e.id and o.doc_kind = 'employment'
        and o.status in ('requested','uploaded') and o.sign_request_id is null
      union all
      select 'signature', s.id, coalesce(s.contract_id, so.contract_id), s.created_at,
             coalesce(s.due_on, (coalesce(s.resent_at, s.sent_at) at time zone 'Asia/Tokyo')::date + 7)
      from public.gw_sign_requests s
      left join public.gw_doc_orders so on so.tenant_id = e.tenant_id and so.employee_id = e.id and so.id = s.order_id
      where s.tenant_id = e.tenant_id and s.employee_id = e.id and s.doc_kind = 'employment'
        and s.status = 'sent' and s.signed_at is null
    ) w
    where w.check_on <= (now() at time zone 'Asia/Tokyo')::date
      and (w.contract_id = c.id or exists (
          select 1 from public.gw_contracts d where d.tenant_id = e.tenant_id and d.employee_id = e.id
            and d.id = w.contract_id and d.status = 'draft' and coalesce(d.contract_type, '') not like '%委託%'
            and (c.id is null or d.created_at >= coalesce(c.confirmed_at,c.created_at))
        ) or (w.contract_id is null
          -- Legacy unlinked requests can be followed up after onboarding. New terms replace older requests.
          and (c.id is null or w.created_at >= coalesce(c.confirmed_at,c.created_at))
          and (e.joined_on is null or (w.created_at at time zone 'Asia/Tokyo')::date >= e.joined_on)
          and not exists (select 1 from public.gw_procedures p where p.tenant_id = e.tenant_id and p.employee_id = e.id
            and p.kind = 'onboarding' and p.status in ('not_started','in_progress'))))
    order by w.check_on, w.created_at, w.source_id limit 1
  ) f on true
  where e.status = 'active' and coalesce(e.employee_kind,'proper') = 'proper'
    and coalesce(e.employment_type,'') not like '%委託%' and coalesce(c.contract_type,'') not like '%委託%'
    and (e.joined_on is null or e.joined_on <= (now() at time zone 'Asia/Tokyo')::date)
    and (e.left_on is null or e.left_on < e.joined_on)
    and not exists (select 1 from public.gw_procedures p where p.tenant_id = e.tenant_id and p.employee_id = e.id
      and p.kind = 'offboarding' and (p.status in ('not_started','in_progress')
        or (p.status = 'done' and (e.joined_on is null or p.target_on >= e.joined_on))))
)
select roster.*,
  case when (completed_at is null and (queue = 'priority' or follow_up_on <= today))
         or step is not null or period_to <= today then 'action'
       when queue = 'verify' and completed_at is null then 'verify'
       when period_to <= today + 30 then 'upcoming'
       when completed_at is not null then 'done' end as bucket
from roster;
revoke all on public.gw_office_contract_review_roster from public, anon, authenticated;
grant select on public.gw_office_contract_review_roster to service_role;
