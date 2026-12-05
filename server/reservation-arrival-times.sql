-- Public availability only: no guest details or occupancy counts are exposed.
create or replace function public.reservation_calendar_arrivals(
 p_from date default '2026-11-11',p_to date default '2027-02-06',p_people integer default 1)
returns table(date date,status text,is_open boolean,bookable boolean,gondolas_available boolean,available_times text[])
language plpgsql stable security definer set search_path='' as $$
begin
 if p_people is null or p_people<1 or p_people>1000 then
  raise exception 'Ungültige Personenzahl.' using errcode='22023';
 end if;
 return query
 with active as (
  select r.date as day,greatest(r.people,0) as people,
   case when t.normalized ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    then split_part(t.normalized,':',1)::integer*60+split_part(t.normalized,':',2)::integer end as minute
  from public.reservations r
  cross join lateral (select substring(replace(btrim(r.time),'.',':') from 1 for 5) as normalized) t
  where r.date between p_from and p_to and r.deleted_at is null
   and r.status in ('Offen','Rückfrage nötig','Bestätigt')
 ), slots as (
  select pg_catalog.to_char(s,'HH24:MI') as arrival,
   extract(hour from s)::integer*60+extract(minute from s)::integer as minute
  from pg_catalog.generate_series(timestamp '2000-01-01 17:00',timestamp '2000-01-01 21:30',interval '30 minutes') s
 )
 select c.date,c.status,c.is_open,c.bookable,c.gondolas_available,
  array(select s.arrival from slots s cross join lateral (
   select sum(a.people) as people,max(a.people) as largest_group,
    count(*) filter(where a.minute=s.minute) as booking_count
   from active a where a.day=c.date and a.minute between s.minute-15 and s.minute+15
  ) o
   where c.bookable and not exists(select 1 from public.reservation_time_blocks b where b.date=c.date and b.time=s.arrival and b.blocked) and o.booking_count<6 and coalesce(o.people,0)+p_people<=case when o.largest_group>=25 then 45 else 35 end order by s.arrival)
 from public.reservation_calendar_gondolas(p_from,p_to) c order by c.date;
end;
$$;
revoke all on function public.reservation_calendar_arrivals(date,date,integer) from public;
grant execute on function public.reservation_calendar_arrivals(date,date,integer) to anon,authenticated;
