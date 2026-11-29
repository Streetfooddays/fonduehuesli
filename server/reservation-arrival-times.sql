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
 with occupancy as (
  select r.date as day,substring(replace(btrim(r.time),'.',':') from 1 for 5) as arrival,sum(greatest(r.people,0)) as people,max(greatest(r.people,0)) as largest_group,count(*) as booking_count
  from public.reservations r
  where r.date between p_from and p_to and r.deleted_at is null
   and r.status in ('Offen','Rückfrage nötig','Bestätigt')
  group by r.date,substring(replace(btrim(r.time),'.',':') from 1 for 5)
 ), slots as (
  select pg_catalog.to_char(s,'HH24:MI') as arrival
  from pg_catalog.generate_series(timestamp '2000-01-01 17:00',timestamp '2000-01-01 21:30',interval '15 minutes') s
 )
 select c.date,c.status,c.is_open,c.bookable,c.gondolas_available,
  array(select s.arrival from slots s left join occupancy o on o.day=c.date and o.arrival=s.arrival
   where c.bookable and coalesce(o.booking_count,0)<6 and coalesce(o.people,0)+p_people<=case when o.largest_group>=25 then 45 else 35 end order by s.arrival)
 from public.reservation_calendar_gondolas(p_from,p_to) c order by c.date;
end;
$$;
revoke all on function public.reservation_calendar_arrivals(date,date,integer) from public;
grant execute on function public.reservation_calendar_arrivals(date,date,integer) to anon,authenticated;
