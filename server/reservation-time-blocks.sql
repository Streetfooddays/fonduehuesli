-- Team-managed, date-specific online arrival blocks. Existing reservations are untouched.
create table public.reservation_time_blocks (
 date date not null,
 time text not null check(time ~ '^(17|18|19|20|21):(00|30)$'),
 blocked boolean not null default true,
 revision integer not null default 1,
 updated_at timestamptz not null default now(),
 updated_by uuid references auth.users(id),
 primary key(date,time)
);
alter table public.reservation_time_blocks enable row level security;
revoke all on public.reservation_time_blocks from public,anon,authenticated;
grant select on public.reservation_time_blocks to authenticated;
create policy calendar_time_team_read on public.reservation_time_blocks for select to authenticated
 using((select private.member_role()) is not null);
create function public.save_calendar_time_block(p jsonb) returns public.reservation_time_blocks
language plpgsql security definer set search_path='' as $$
declare d date; t text; old public.reservation_time_blocks; result public.reservation_time_blocks;
begin
 if auth.uid() is null or private.member_role() is null then raise exception 'Kein Zugriff.' using errcode='42501';end if;
 d:=(p->>'date')::date;t:=p->>'time';
 if d is null or d not between date '2026-11-11' and date '2027-02-06' or t is null or t !~ '^(17|18|19|20|21):(00|30)$' or jsonb_typeof(p->'blocked') is distinct from 'boolean' then
  raise exception 'Datum, Uhrzeit und Sperre prüfen.' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended('reservation-time:'||d::text||':'||t,0));
 select * into old from public.reservation_time_blocks b where b.date=d and b.time=t;
 if coalesce(old.revision,0) is distinct from (p->>'revision')::integer then
  raise exception 'Diese Uhrzeit wurde zwischenzeitlich geändert. Bitte aktualisieren.' using errcode='40001';end if;
 insert into public.reservation_time_blocks(date,time,blocked,revision,updated_by)
 values(d,t,(p->>'blocked')::boolean,coalesce(old.revision,0)+1,auth.uid())
 on conflict(date,time) do update set blocked=excluded.blocked,revision=excluded.revision,updated_at=now(),updated_by=auth.uid()
 returning * into result;
 return result;
end;
$$;
revoke all on function public.save_calendar_time_block(jsonb) from public,anon;
grant execute on function public.save_calendar_time_block(jsonb) to authenticated;
