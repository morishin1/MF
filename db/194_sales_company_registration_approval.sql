-- Corporate registrations completed on enger.jp, reviewed by the Eight Sales team.
-- Only the Sales server can list or approve applications. A company is linked explicitly.
create or replace view enger.sales_pending_registrations with (security_invoker=true) as
select u.id as user_id, lower(btrim(u.email)) as email,
       coalesce(r.company_name,a.company_name) as company_name,
       coalesce(nullif(a.name,''),u.raw_user_meta_data->>'contact_name') as contact_name,
       left(u.raw_user_meta_data->>'company_url',200) as website,
       coalesce(r.accepted_at,a.created_at) as submitted_at,
       coalesce(r.id,a.id) as application_id
from auth.users u
left join lateral (
  select b.id,b.company_name,b.accepted_at from enger.bn_registration_consent b
  where b.user_id=u.id and b.notice_version='business-registration-2026-12-12'
  order by b.accepted_at desc,b.id desc limit 1
) r on true
left join enger.app_users a on lower(a.email)=lower(u.email)
where u.email_confirmed_at is not null and u.deleted_at is null
  and (u.banned_until is null or u.banned_until<=now())
  and u.raw_app_meta_data->'apps'='["business"]'::jsonb
  and (a.id is null or (a.role='client' and a.status in ('pending','active')))
  and (r.id is not null or (a.status='pending' and nullif(btrim(a.company_name),'') is not null))
  and not exists(select 1 from public.gw_employees e where e.user_id=u.id or lower(e.email)=lower(u.email))
  and not exists(select 1 from enger.dx2_company_portal_members m where m.auth_user_id=u.id);
revoke all on enger.sales_pending_registrations from public,anon,authenticated,service_role;

create or replace function enger.sales_registration_matches(p_tenant uuid,p_name text)
returns table(id uuid, name text, company_no text, website text, selectable boolean)
language sql stable set search_path='' as $$
  select c.id,c.name,c.company_no::text,c.website,
         c.deleted_at is null and not coalesce(c.caution,false) and exists(
           select 1 from enger.dx2_sales_company_directory_for_tenant d
           where d.tenant_id=p_tenant and d.id=c.id and d.directory_hidden_at is null
         )
  from enger.companies c
  where enger.bn_registration_company_key(c.name)=enger.bn_registration_company_key(p_name)
$$;
revoke all on function enger.sales_registration_matches(uuid,text) from public,anon,authenticated,service_role;

create or replace function enger.list_sales_registrations(p_tenant uuid,p_offset integer,p_count_only boolean)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare total integer; items jsonb;
begin
  if p_tenant is distinct from '4c19bc4d-ad43-4e6a-9d93-9e6091d0dbac'::uuid then
    raise exception 'wrong_tenant' using errcode='42501';
  end if;
  select count(*) into total from enger.sales_pending_registrations;
  if p_count_only then return jsonb_build_object('total',total); end if;
  select coalesce(jsonb_agg(to_jsonb(s) order by s.submitted_at desc,s.user_id),'[]'::jsonb) into items from (
    select q.*, coalesce((select jsonb_agg(to_jsonb(c) order by c.name,c.company_no)
                           from enger.sales_registration_matches(p_tenant,q.company_name) c where c.selectable),'[]'::jsonb) as companies,
           exists(select 1 from enger.sales_registration_matches(p_tenant,q.company_name) c) as has_match
    from (select * from enger.sales_pending_registrations order by submitted_at desc,user_id
          limit 20 offset greatest(0,p_offset)) q
  ) s;
  return jsonb_build_object('total',total,'items',items);
end $$;
revoke all on function enger.list_sales_registrations(uuid,integer,boolean) from public,anon,authenticated;
grant execute on function enger.list_sales_registrations(uuid,integer,boolean) to service_role;

create or replace function enger.approve_sales_registration(
  p_tenant uuid,p_actor uuid,p_user uuid,p_application uuid,p_company uuid,p_create boolean
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  applicant enger.sales_pending_registrations%rowtype;
  member_row enger.dx2_company_portal_members%rowtype;
  actor_email text; actor_name text; target uuid; member_role text; result jsonb;
begin
  if p_tenant is distinct from '4c19bc4d-ad43-4e6a-9d93-9e6091d0dbac'::uuid
     or p_create is null or p_create<>(p_company is null) or p_actor=p_user then
    raise exception 'invalid_request' using errcode='22023';
  end if;
  select e.email,e.display_name into actor_email,actor_name from public.gw_employees e
   where e.tenant_id=p_tenant and e.user_id=p_actor and e.status is distinct from 'left' and (e.left_on is null or e.left_on>current_date);
  if not found then raise exception 'invalid_actor' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('sales-registration:'||p_user::text,0));
  -- Lock the verified identity and any existing account before reading its current eligibility.
  perform 1 from auth.users u where u.id=p_user for update;
  perform 1 from enger.app_users a join auth.users u on lower(u.email)=lower(a.email)
   where u.id=p_user for update of a;
  select m.* into member_row from enger.dx2_company_portal_members m where m.auth_user_id=p_user for update;
  if found then
    if member_row.disabled_at is null and member_row.tenant_id=p_tenant
       and (p_create or member_row.company_id=p_company)
       and exists(select 1 from enger.dx2_company_portal_events e where e.member_id=member_row.id
         and e.action='registration.approved' and e.target_id=p_application::text
         and (e.detail->>'createdCompany')::boolean=p_create)
    then return jsonb_build_object('approved',true,'companyId',member_row.company_id,'alreadyApproved',true); end if;
    raise exception 'membership_conflict' using errcode='P0001';
  end if;
  select * into applicant from enger.sales_pending_registrations q where q.user_id=p_user and q.application_id=p_application;
  if not found then raise exception 'application_changed' using errcode='P0001'; end if;
  perform pg_advisory_xact_lock(hashtextextended('sales-registration-company:'||enger.bn_registration_company_key(applicant.company_name),0));
  if p_create then
    if exists(select 1 from enger.sales_registration_matches(p_tenant,applicant.company_name)) then
      raise exception 'company_changed' using errcode='P0001'; end if;
    insert into enger.companies(name,contact_name,contact_email,website)
      values(applicant.company_name,applicant.contact_name,applicant.email,
             case when applicant.website ~* '^https?://' then applicant.website end) returning id into target;
  else
    perform 1 from enger.companies c where c.id=p_company for update;
    if not exists(select 1 from enger.sales_registration_matches(p_tenant,applicant.company_name)
                  where id=p_company and selectable) then
      raise exception 'company_changed' using errcode='P0001'; end if;
    target:=p_company;
  end if;
  select m.* into member_row from enger.dx2_company_portal_members m where m.email=applicant.email for update;
  if found then
    if member_row.company_id<>target or member_row.tenant_id<>p_tenant or member_row.disabled_at is not null
       or member_row.auth_user_id is not null then raise exception 'membership_conflict' using errcode='P0001'; end if;
    update enger.dx2_company_portal_members set auth_user_id=p_user,registered_at=now()
     where id=member_row.id;
    update enger.dx2_company_portal_invites set revoked_at=now()
     where member_id=member_row.id and used_at is null and revoked_at is null;
  else
    select case when exists(select 1 from enger.dx2_company_portal_members m where m.company_id=target)
           then 'member' else 'admin' end into member_role;
    insert into enger.dx2_company_portal_members(tenant_id,company_id,email,display_name,role,auth_user_id,registered_at,created_by)
      values(p_tenant,target,applicant.email,left(coalesce(nullif(applicant.contact_name,''),applicant.company_name),100),
             member_role,p_user,now(),p_actor) returning * into member_row;
  end if;
  update enger.app_users set status='active',approved_at=coalesce(approved_at,now()),
     approved_by_email=actor_email,approved_by_name=actor_name
   where lower(email)=applicant.email and role='client' and status in ('active','pending');
  if not found then
    insert into enger.app_users(email,name,company_name,role,status,approved_at,approved_by_email,approved_by_name)
      values(applicant.email,applicant.contact_name,applicant.company_name,'client','active',now(),actor_email,actor_name);
  end if;
  result:=enger.activate_business_registration(p_user,member_row.id,target);
  insert into enger.dx2_company_portal_events(company_id,member_id,actor_kind,actor_user_id,action,target_id,detail)
    values(target,member_row.id,'staff',p_actor,'registration.approved',p_application::text,
           jsonb_build_object('createdCompany',p_create,'participationState',result->>'state'));
  return jsonb_build_object('approved',true,'companyId',target,'alreadyApproved',false,'participationState',result->>'state');
end $$;
revoke all on function enger.approve_sales_registration(uuid,uuid,uuid,uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function enger.approve_sales_registration(uuid,uuid,uuid,uuid,uuid,boolean) to service_role;
notify pgrst,'reload schema';
