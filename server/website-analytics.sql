-- Anonymous, short-lived sessions. No names, email addresses, IPs or full referrer URLs.
create table private.website_sessions(id uuid primary key,started timestamptz not null default now(),seen timestamptz not null default now(),source text not null check(source in ('blick','google','social','newsletter','referral','direct')));
create table private.website_events(id uuid primary key,session_id uuid not null references private.website_sessions(id) on delete cascade,at timestamptz not null default now(),page text not null check(length(page)<=100),kind text not null check(kind in ('view','vote')));
create index website_events_at on private.website_events(at);
create index website_sessions_seen on private.website_sessions(seen);
alter table private.website_sessions enable row level security;
alter table private.website_events enable row level security;
revoke all on private.website_sessions,private.website_events from public,anon,authenticated;
create function public.website_track(p jsonb) returns void language plpgsql security definer set search_path='' as $$
declare sid uuid; eid uuid; src text; page text; kind text;
begin
 if jsonb_typeof(p)<>'object' or octet_length(p::text)>1000 then return; end if;
 sid:=(p->>'session')::uuid; eid:=(p->>'id')::uuid; src:=p->>'source'; page:=p->>'page';kind:=p->>'kind';
 if sid is null or eid is null or src is null or src not in ('blick','google','social','newsletter','referral','direct') or kind is null or kind not in ('view','ping','vote') or page is null or page not in ('/','/index.html','/speisekarte.html','/gruppenangebot.html','/fondue-catering.html','/einblicke.html','/einblicke1.html','/gutscheine.html','/kontakt-und-anfahrt.html','/silvestermenuuml.html') then return;end if;
 insert into private.website_sessions(id,source) values(sid,src) on conflict(id) do update set seen=now() where private.website_sessions.seen<now()-interval '10 seconds';
 if kind<>'ping' and (select count(*) from private.website_events where session_id=sid and at>now()-interval '1 minute')<30 then
 insert into private.website_events(id,session_id,page,kind) values(eid,sid,page,kind) on conflict do nothing;end if;
end;$$;
revoke all on function public.website_track(jsonb) from public;
grant execute on function public.website_track(jsonb) to anon,authenticated;
create function public.website_statistics(p_days integer default 14) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare startday date; result jsonb;
begin
 if auth.uid() is null or private.member_role() is null then raise exception 'Nur für das Team.' using errcode='42501';end if;
 startday:=(now() at time zone 'Europe/Zurich')::date-least(90,greatest(1,coalesce(p_days,14)))+1;
 select jsonb_build_object('since',(select min(started) from private.website_sessions),'now',now(),'active',(select count(*) from private.website_sessions where seen>now()-interval '90 seconds'),'days',(
 select jsonb_agg(jsonb_build_object('date',d,'views',(select count(*) from private.website_events where kind='view' and (at at time zone 'Europe/Zurich')::date=d),'visits',(select count(*) from private.website_sessions where (started at time zone 'Europe/Zurich')::date=d),'blick',(select count(*) from private.website_sessions where source='blick' and (started at time zone 'Europe/Zurich')::date=d),'votes',(select count(*) from private.website_events where kind='vote' and (at at time zone 'Europe/Zurich')::date=d)) order by d) from (select generate_series(startday,(now() at time zone 'Europe/Zurich')::date,interval '1 day')::date d) dates),
 'hours',(select coalesce(jsonb_agg(row_to_json(h) order by h.hour),'[]'::jsonb) from (select to_char(at at time zone 'Europe/Zurich','HH24:00') as "hour",count(*) views from private.website_events where kind='view' and (at at time zone 'Europe/Zurich')::date=(now() at time zone 'Europe/Zurich')::date group by 1) h),
 'sources',(select coalesce(jsonb_agg(row_to_json(s) order by s.visits desc),'[]'::jsonb) from (select source,count(*) visits from private.website_sessions where (started at time zone 'Europe/Zurich')::date>=startday group by source) s)) into result;
 return result;
end;$$;
revoke all on function public.website_statistics(integer) from public,anon;
grant execute on function public.website_statistics(integer) to authenticated;
