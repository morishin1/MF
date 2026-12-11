-- Marketing 会員推移。専用スキーマに原本を隔離し、GWには集計だけを渡す。
-- 対象DBは既存3事業の共用DB。テナントを一意に特定できなければ中止する。
begin;
create schema if not exists marketing_insights;
revoke all on schema marketing_insights from public,anon,authenticated;
grant usage on schema marketing_insights to service_role;

create table if not exists marketing_insights.owner (
  singleton boolean primary key default true check(singleton),
  tenant_id uuid not null references public.tenants(id)
);
do $$
declare target uuid;
begin
  select tenant_id into strict target from public.gw_web_projects
  where domain in ('8grp.co.jp','8sp.jp') and enabled
  group by tenant_id having count(distinct domain)=2;
  insert into marketing_insights.owner(tenant_id) values(target) on conflict do nothing;
  if (select tenant_id from marketing_insights.owner) is distinct from target then
    raise exception 'Marketing tenant has changed';
  end if;
end $$;

create table if not exists public.gw_marketing_acquisition (
  tenant_id uuid primary key references public.tenants(id),
  refreshed_at timestamptz not null,
  report jsonb not null
);
alter table public.gw_marketing_acquisition enable row level security;
revoke all on public.gw_marketing_acquisition from public,anon,authenticated;
grant select on public.gw_marketing_acquisition to authenticated;
drop policy if exists marketing_read_report on public.gw_marketing_acquisition;
create policy marketing_read_report on public.gw_marketing_acquisition for select to authenticated
  using (public.gw_has_role(tenant_id,'owner') or public.gw_has_app(tenant_id,'marketing'));

-- Slack は専用送信先の明示設定がある場合のみ。応答不明時は二重送信しない。
create table if not exists public.gw_marketing_summary_delivery (
  tenant_id uuid not null references public.gw_marketing_acquisition(tenant_id),
  day date not null,
  state text not null default 'claimed' check(state in ('claimed','sent','failed')),
  primary key(tenant_id,day)
);
alter table public.gw_marketing_summary_delivery enable row level security;
revoke all on public.gw_marketing_summary_delivery from public,anon,authenticated;
grant select,insert,update on public.gw_marketing_summary_delivery to service_role;
grant select on public.gw_marketing_acquisition to service_role;

-- URL・ブラウザーの識別情報・IPは保存しない。id は最長7日の流入単位。
create table if not exists marketing_insights.visit (
  site text not null check(site in ('e','d','s')), id uuid not null,
  touched timestamptz not null default now(), source text not null, campaign text not null,
  content text not null, article text not null,
  primary key(site,id)
);
create index if not exists marketing_visit_day on marketing_insights.visit(touched);
create table if not exists marketing_insights.inquiry (
  record_id uuid primary key, visit_id uuid not null, linked_at timestamptz not null default now()
);
create table if not exists marketing_insights.stock (
  day date primary key, measured timestamptz not null, e integer not null,d integer not null,s integer not null
);
create table if not exists marketing_insights.throttle (
  bucket text primary key, at_minute timestamptz not null, hits integer not null
);
alter table marketing_insights.visit enable row level security;
alter table marketing_insights.inquiry enable row level security;
alter table marketing_insights.stock enable row level security;
alter table marketing_insights.owner enable row level security;
alter table marketing_insights.throttle enable row level security;
revoke all on all tables in schema marketing_insights from public,anon,authenticated;
grant insert,select on marketing_insights.visit,marketing_insights.inquiry to service_role;
grant select,insert,update on marketing_insights.throttle to service_role;

-- サイトのサーバーからのみ利用する。受け付けたかを公開サイトの訪問者に返さない。
create or replace function public.gw_collect_acquisition(
  p_site text, p_visit uuid, p_bucket text, p_source text default '', p_campaign text default '',
  p_content text default '', p_article text default '', p_record uuid default null
) returns void language plpgsql security invoker set search_path='' as $$
declare n integer;
begin
  if p_site not in ('e','d','s') or p_visit is null or p_bucket is null
    or p_bucket !~ '^[0-9a-f]{32}$' or p_source !~ '^[a-z0-9_-]{0,32}$'
    or p_campaign !~ '^[a-z0-9_-]{0,64}$' or p_content !~ '^[a-z0-9_-]{0,64}$'
    or p_article !~ '^[a-z0-9_-]{0,160}$' then return; end if;
  insert into marketing_insights.throttle as t(bucket,at_minute,hits)
    values(p_site||p_bucket,date_trunc('minute',now()),1)
    on conflict(bucket) do update set at_minute=excluded.at_minute,
      hits=case when t.at_minute=excluded.at_minute then t.hits+1 else 1 end returning hits into n;
  if n>90 then return; end if;
  if p_record is not null then
    if p_site='s' then
      insert into marketing_insights.inquiry(record_id,visit_id) values(p_record,p_visit)
        on conflict do nothing;
    end if;
    return;
  end if;
  insert into marketing_insights.visit(site,id,source,campaign,content,article)
  values(p_site,p_visit,p_source,p_campaign,p_content,p_article) on conflict do nothing;
end $$;
revoke all on function public.gw_collect_acquisition(text,uuid,text,text,text,text,text,uuid) from public,anon,authenticated;
grant execute on function public.gw_collect_acquisition(text,uuid,text,text,text,text,text,uuid) to service_role;

-- サービス登録元を確認できた人だけ。招待は記事の成果から外す。
create or replace view marketing_insights.members with (security_invoker=true) as
select p.id, case when p.signup_source='lms' then 'd' else 'e' end as site,
       p.created_at as started,
       case when u.email_confirmed_at is not null then greatest(u.email_confirmed_at,p.created_at) end as ready,
       p.signup_source='enger_lp_business' as business,
       p.approval_status='approved' and p.suspended_at is null and p.login_suspended_at is null
         and p.withdrawal_completed_at is null and u.email_confirmed_at is not null as active,
       coalesce(u.raw_user_meta_data ? 'invite_token',false) as invited,
       u.raw_user_meta_data->>'gw_visit' as visit_key
from public.profiles p left join auth.users u using(id)
where p.role='student' and p.signup_source in ('lms','enger_lp','enger_lp_start','enger_lp_business','x','qr')
union all
select m.id,'s',m.created_at,m.created_at,false,m.status='active',m.invited_by is not null,null
from public.space_members m where m.role='member';

-- 1訪問に対して1件まで。問い合わせ→会員は同じmember_idだけを利用する。
-- 対象期間は初回訪問の日付で切り、確認が翌日になった人も7日以内なら同じ組に含める。
create or replace view marketing_insights.attribution with (security_invoker=true) as
with matches as (
  select v.site,v.id as vid,v.touched,m.id as mid,m.ready
  from marketing_insights.visit v join marketing_insights.members m
    on m.site=v.site and m.visit_key=v.id::text
  where not m.invited and v.site in ('e','d') and m.started>=v.touched and m.ready<v.touched+interval '168 hours'
  union all
  select v.site,v.id,v.touched,m.id,m.ready
  from marketing_insights.inquiry i join marketing_insights.visit v on v.site='s' and v.id=i.visit_id
  join public.rental_records r on r.id=i.record_id
  join marketing_insights.members m on m.site='s' and m.id=r.member_id
  where not m.invited and r.created_at between v.touched and m.started
    and i.linked_at between r.created_at and r.created_at+interval '10 minutes'
    and m.ready<v.touched+interval '168 hours'
), last_touch as (
  select distinct on (site,mid) site,vid,mid,ready from matches
  order by site,mid,touched desc,vid
)
select v.site,v.touched,v.source,v.campaign,v.content,v.article,min(t.ready) as converted
from marketing_insights.visit v left join last_touch t on t.site=v.site and t.vid=v.id
group by v.site,v.id;

create or replace function marketing_insights.refresh() returns void
language plpgsql security invoker set search_path='' as $$
declare
  today date := (now() at time zone 'Asia/Tokyo')::date;
  target uuid;
  payload jsonb;
begin
  if not pg_try_advisory_xact_lock(hashtext('marketing_insights.refresh')) then return; end if;
  select tenant_id into strict target from marketing_insights.owner;
  delete from marketing_insights.visit where touched < now()-interval '100 days';
  delete from marketing_insights.inquiry where linked_at < now()-interval '100 days';
  delete from marketing_insights.throttle where at_minute < now()-interval '10 minutes';
  insert into marketing_insights.stock(day,measured,e,d,s)
    select today,now(),count(*) filter(where site='e'),count(*) filter(where site='d'),count(*) filter(where site='s')
    from marketing_insights.members where active
    on conflict(day) do update set measured=excluded.measured,e=excluded.e,d=excluded.d,s=excluded.s;

WITH period AS (
  SELECT (now() AT TIME ZONE 'Asia/Tokyo')::date AS end_excl
), calendar AS (
  SELECT end_excl - i AS d FROM period CROSS JOIN generate_series(1,84) i
), registrations AS (
  select case when site='s' then 'space' when site='d' then 'dojo'
              when business then 'business' else 'enger' end as service,
         (started at time zone 'Asia/Tokyo')::date as started, (ready at time zone 'Asia/Tokyo')::date as ready,
         ready is not null as verified, invited,
         site='s' and exists(select 1 from public.rental_records r where r.member_id=m.id
                and r.source='HP予約フォーム' and r.created_at<(end_excl::timestamp at time zone 'Asia/Tokyo')) as web_link
  from marketing_insights.members m cross join period
), signups AS (
  SELECT started d,
    count(*) FILTER (WHERE service IN ('enger','business')) AS e_reg,
    count(*) FILTER (WHERE service='dojo') AS d_reg,
    count(*) FILTER (WHERE service='dojo' AND (NOT verified OR ready>=end_excl)) AS d_pending,
    count(*) FILTER (WHERE service IN ('enger','business') AND (NOT verified OR ready>=end_excl)) AS e_pending
  FROM registrations CROSS JOIN period GROUP BY 1
), completions AS (
  SELECT ready d,
    count(*) FILTER (WHERE service IN ('enger','business')) AS e_ok,
    count(*) FILTER (WHERE service='business') AS e_biz,
    count(*) FILTER (WHERE service='dojo') AS d_ok,
    count(*) FILTER (WHERE service='space') AS s_ok,
    count(*) FILTER (WHERE service='space' AND invited) AS s_inv,
    count(*) FILTER (WHERE service='space' AND web_link) AS s_web
  FROM registrations WHERE verified GROUP BY 1
), articles AS (
  SELECT event_day d, count(*) FILTER(WHERE event_type='view') AS e_view,
         count(*) FILTER(WHERE event_type IN ('apply_click','consult_click')) AS e_cta
  FROM public.enger_lp_column_events, period
  WHERE event_day>=end_excl-84 AND event_day<end_excl GROUP BY 1
), social AS (
  SELECT visit_day d, count(*) AS e_x FROM enger.lp_x_access, period
  WHERE visit_day>=end_excl-84 AND visit_day<end_excl GROUP BY 1
), diagnosis AS (
  SELECT (f.created_at AT TIME ZONE 'Asia/Tokyo')::date d,
    count(*) FILTER (WHERE event='shindan_start') AS d_start,
    count(*) FILTER (WHERE event='diagnosis_complete') AS d_finish,
    count(*) FILTER (WHERE event='shindan_start' AND nullif(trim(utm_source),'') IS NOT NULL) AS d_utm
  FROM lms.mgn_funnel_events f,period
  WHERE env='production' AND f.created_at >= ((end_excl-84)::timestamp AT TIME ZONE 'Asia/Tokyo')
    AND f.created_at < (end_excl::timestamp AT TIME ZONE 'Asia/Tokyo') GROUP BY 1
), space_posts AS (
  SELECT (posted_at AT TIME ZONE 'Asia/Tokyo')::date d, count(*) AS s_posts
  FROM public.space_article_social a
    CROSS JOIN LATERAL (VALUES (a.instagram_posted_at),(a.x_posted_at)) AS posts(posted_at)
  WHERE posted_at IS NOT NULL GROUP BY 1
), unassigned AS (
  SELECT (p.created_at AT TIME ZONE 'Asia/Tokyo')::date d, count(*) AS other_reg
  FROM public.profiles p
  WHERE p.role='student' AND nullif(p.signup_source,'') IS NULL
    AND NOT EXISTS(SELECT 1 FROM public.space_members m WHERE m.id=p.id)
  GROUP BY 1
), outcomes as (
  select (created_at at time zone 'Asia/Tokyo')::date as d, 'applications' as kind, 0::numeric yen
    from enger.applications where created_at>=now()-interval '86 days'
  union all select meeting_date,'interviews',0 from enger.proposals
    where meeting_status='日程確定' and deleted_at is null and meeting_date>=current_date-86
  union all select (created_at at time zone 'Asia/Tokyo')::date,'contracts',0
    from enger.engagements where status in ('予定','稼働中') and created_at>=now()-interval '86 days'
  union all select (paid_at at time zone 'Asia/Tokyo')::date,'courses',amount_jpy from lms.course_orders
    where paid_at>=now()-interval '86 days' and status='paid' and amount_jpy>0
  union all select (created_at at time zone 'Asia/Tokyo')::date,'bookings',0 from public.space_bookings
    where status in ('confirmed','done') and created_at>=now()-interval '86 days'
  union all select (paid_at at time zone 'Asia/Tokyo')::date,'paid',total from public.space_invoices
    where document_type='invoice' and status='paid' and paid_at>=now()-interval '86 days'
  union all select (withdrawal_completed_at at time zone 'Asia/Tokyo')::date,
    case when signup_source='lms' then 'd_exit' else 'e_exit' end,0 from public.profiles
    where role='student' and signup_source in ('lms','enger_lp','enger_lp_start','enger_lp_business','x','qr')
    and withdrawal_completed_at>=now()-interval '86 days'
), business as (
  select d,count(*) filter(where kind='applications') as applications,
        count(*) filter(where kind='interviews') as interviews,
        count(*) filter(where kind='contracts') as contracts,
        count(*) filter(where kind='courses') as courses,
        count(*) filter(where kind='bookings') as bookings,
        count(*) filter(where kind='paid') as paid,
        count(*) filter(where kind='e_exit') as e_exit,
        count(*) filter(where kind='d_exit') as d_exit,
        sum(yen) filter(where kind='courses') as course_yen,
        sum(yen) filter(where kind='paid') as space_yen from outcomes group by d
), daily as (
SELECT to_char(c.d,'YYYY-MM-DD') AS day,
  coalesce(e_reg,0) AS e_reg,
  coalesce(e_ok,0) AS e_ok,
  coalesce(e_biz,0) AS e_biz,
  coalesce(e_pending,0) AS e_pending,
  coalesce(d_reg,0) AS d_reg,
  coalesce(d_ok,0) AS d_ok,
  coalesce(d_pending,0) AS d_pending,
  coalesce(s_ok,0) AS s_ok,
  coalesce(s_inv,0) AS s_inv,
  coalesce(s_web,0) AS s_web,
  coalesce(e_view,0) AS e_view,
  coalesce(e_cta,0) AS e_cta,
  coalesce(e_x,0) AS e_x,
  coalesce(d_start,0) AS d_start,
  coalesce(d_finish,0) AS d_finish,
  coalesce(d_utm,0) AS d_utm,
  coalesce(s_posts,0) AS s_posts,
  coalesce(other_reg,0) AS other_reg,
  coalesce(applications,0) as applications,
  coalesce(interviews,0) as interviews,
  coalesce(contracts,0) as contracts,
  coalesce(courses,0) as courses,
  coalesce(bookings,0) as bookings,
  coalesce(paid,0) as paid,
  coalesce(e_exit,0) as e_exit,
  coalesce(d_exit,0) as d_exit,
  coalesce(course_yen,0) as course_yen,
  coalesce(space_yen,0) as space_yen
FROM calendar c LEFT JOIN business USING(d)
LEFT JOIN signups USING(d) LEFT JOIN completions USING(d)
LEFT JOIN articles USING(d) LEFT JOIN social USING(d)
LEFT JOIN diagnosis USING(d) LEFT JOIN space_posts USING(d)
LEFT JOIN unassigned USING(d)
), channels as (
  select site,(touched at time zone 'Asia/Tokyo')::date as day,source,campaign,content,article,
         count(*) as visits,count(converted) filter(where converted<end_excl::timestamp at time zone 'Asia/Tokyo') as conversions
  from marketing_insights.attribution cross join period
  where touched>=(end_excl-84)::timestamp at time zone 'Asia/Tokyo' and touched<end_excl::timestamp at time zone 'Asia/Tokyo'
  group by 1,2,3,4,5,6
), spans as (
  select '7' as code,end_excl-7 as start_day,end_excl as stop_day from period
  union all select '30',end_excl-30,end_excl from period
  union all select 'm',date_trunc('month',end_excl-1)::date,end_excl from period
), ranked as (
  select code,site,source,campaign,content,article,sum(visits) visits,sum(conversions) conversions,
         row_number() over(partition by code,site order by sum(conversions) desc,sum(visits) desc,source,campaign,content,article) as pos
  from spans join channels on day>=start_day and day<stop_day group by 1,2,3,4,5,6
)
select jsonb_build_object(
  'days',(select jsonb_agg(to_jsonb(daily) order by day) from daily),
  'stock',(select jsonb_agg(to_jsonb(s.*) order by s.day) from marketing_insights.stock s,period
           where s.day between end_excl-85 and end_excl),
  'ranking',coalesce((select jsonb_agg(to_jsonb(r) order by code,site,pos) from ranked r where pos<=30),'[]'::jsonb),
  'traffic',coalesce((select jsonb_agg(to_jsonb(t)) from (
     select site,day,sum(visits) visits,sum(conversions) conversions,
         sum(case when article<>'' then visits else 0 end) as article_visits
     from channels group by 1,2) t),'[]'::jsonb)
) into payload;
  insert into public.gw_marketing_acquisition(tenant_id,refreshed_at,report)
    values(target,now(),payload)
    on conflict(tenant_id) do update set refreshed_at=excluded.refreshed_at,report=excluded.report;
end $$;
revoke all on function marketing_insights.refresh() from public,anon,authenticated,service_role;
select marketing_insights.refresh();
-- UTC 14:59 は JST 23:59。毎時14・29・44・59分に同じジョブを実行する。
select cron.schedule('gw-marketing-acquisition','14,29,44,59 * * * *','select marketing_insights.refresh()');
commit;
