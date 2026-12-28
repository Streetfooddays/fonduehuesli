-- Track the current Weissgold pop-up order link without collecting personal data.
alter table private.website_events drop constraint website_events_kind_check;
alter table private.website_events add constraint website_events_kind_check check(kind in ('view','vote','popup_weissgold'));
create index if not exists website_events_popup_at on private.website_events(at desc) where kind='popup_weissgold';
create or replace function public.website_track(p jsonb) returns void language plpgsql security definer set search_path='' as $$
declare sid uuid; eid uuid; src text; page text; kind text;
begin
 if jsonb_typeof(p)<>'object' or octet_length(p::text)>1000 then return; end if;
 sid:=(p->>'session')::uuid; eid:=(p->>'id')::uuid; src:=p->>'source'; page:=p->>'page';kind:=p->>'kind';
 if sid is null or eid is null or src is null or src not in ('blick','google','social','newsletter','referral','direct') or kind is null or kind not in ('view','ping','vote','popup_weissgold') or page is null or page not in ('/','/index.html','/speisekarte.html','/gruppenangebot.html','/fondue-catering.html','/einblicke.html','/einblicke1.html','/gutscheine.html','/kontakt-und-anfahrt.html','/silvestermenuuml.html') then return;end if;
 insert into private.website_sessions(id,source) values(sid,src) on conflict(id) do update set seen=now() where private.website_sessions.seen<now()-interval '10 seconds';
 if kind<>'ping' and (select count(*) from private.website_events where session_id=sid and at>now()-interval '1 minute')<30 then
 insert into private.website_events(id,session_id,page,kind) values(eid,sid,page,kind) on conflict do nothing;end if;
end;$$;
revoke all on function public.website_track(jsonb) from public;
grant execute on function public.website_track(jsonb) to anon,authenticated;
create or replace function public.website_statistics(p_days integer default 14) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare startday date; result jsonb;
begin
 if auth.uid() is null or private.member_role() is null then raise exception 'Nur für das Team.' using errcode='42501';end if;
 startday:=(now() at time zone 'Europe/Zurich')::date-least(90,greatest(1,coalesce(p_days,14)))+1;
 select jsonb_build_object('since',(select min(started) from private.website_sessions),'now',now(),'active',(select count(*) from private.website_sessions where seen>now()-interval '90 seconds'),'days',(
 select jsonb_agg(jsonb_build_object('date',d,'views',(select count(*) from private.website_events where kind='view' and (at at time zone 'Europe/Zurich')::date=d),'visits',(select count(*) from private.website_sessions where (started at time zone 'Europe/Zurich')::date=d),'blick',(select count(*) from private.website_sessions where source='blick' and (started at time zone 'Europe/Zurich')::date=d),'votes',(select count(*) from private.website_events where kind='vote' and (at at time zone 'Europe/Zurich')::date=d)) order by d) from (select generate_series(startday,(now() at time zone 'Europe/Zurich')::date,interval '1 day')::date d) dates),
 'hours',(select coalesce(jsonb_agg(row_to_json(h) order by h.hour),'[]'::jsonb) from (select to_char(at at time zone 'Europe/Zurich','HH24:00') as "hour",count(*) views from private.website_events where kind='view' and (at at time zone 'Europe/Zurich')::date=(now() at time zone 'Europe/Zurich')::date group by 1) h),
 'popup',jsonb_build_object(
 'clicks',(select count(*) from private.website_events where kind='popup_weissgold' and at >= startday::timestamp at time zone 'Europe/Zurich'),
 'sessions',(select count(distinct session_id) from private.website_events where kind='popup_weissgold' and at >= startday::timestamp at time zone 'Europe/Zurich'),
 'today',(select count(*) from private.website_events where kind='popup_weissgold' and (at at time zone 'Europe/Zurich')::date=(now() at time zone 'Europe/Zurich')::date),
 'recent',(select coalesce(jsonb_agg(row_to_json(c) order by c.at desc),'[]'::jsonb) from (
 select ev.at, left(md5(ev.session_id::text),10) as visitor, s.source, ev.page
 from private.website_events ev join private.website_sessions s on s.id=ev.session_id
 where ev.kind='popup_weissgold' and ev.at >= startday::timestamp at time zone 'Europe/Zurich'
 order by ev.at desc limit 100) c)),
 'sources',(select coalesce(jsonb_agg(row_to_json(s) order by s.visits desc),'[]'::jsonb) from (select source,count(*) visits from private.website_sessions where (started at time zone 'Europe/Zurich')::date>=startday group by source) s)) into result;
 return result;
end;$$;
revoke all on function public.website_statistics(integer) from public,anon;
grant execute on function public.website_statistics(integer) to authenticated;
