begin;
do $test$
declare d date; a text[];
begin
 select c.date into d from public.reservation_calendar() c where c.bookable and c.date>current_date and not exists(select 1 from public.reservations r where r.date=c.date) limit 1;
 assert d is not null,'Need a free future day';
 select available_times into a from public.reservation_calendar_arrivals(d,d,1);
 assert cardinality(a)=10 and a[1]='17:00' and a[10]='21:30','Exactly ten half-hour choices';
 assert not exists(select 1 from unnest(a) t where right(t,2) not in ('00','30')),'No quarter-hour choices';
 insert into public.reservations(id,date,time,period,people,data,status,source) values
 ('test-arrival-a',d,'18:00','abend',20,'{}','Bestätigt','Test'),
 ('test-arrival-before',d,'17:45','abend',10,'{}','Offen','Test'),
 ('test-arrival-after',d,'18:15','abend',4,'{}','Rückfrage nötig','Test'),
 ('test-arrival-cancelled',d,'18:00','abend',100,'{}','Storniert','Test'),
 ('test-arrival-waiting',d,'18:00','abend',100,'{}','Warteliste','Test');
 insert into public.reservations(id,date,time,period,people,data,status,source,deleted_at) values
 ('test-arrival-deleted',d,'18:00','abend',100,'{}','Bestätigt','Test',now());
 select available_times into a from public.reservation_calendar_arrivals(d,d,1);
 assert '18:00'=any(a),'34 including both quarter-hour neighbours leaves one place';
 select available_times into a from public.reservation_calendar_arrivals(d,d,2);
 assert not ('18:00'=any(a)),'Both neighbours count towards normal capacity';
 assert '18:30'=any(a),'The 18:00 group is outside the 18:30 window';
 update public.reservations set people=5 where id='test-arrival-after';
 select available_times into a from public.reservation_calendar_arrivals(d,d,1);
 assert not ('18:00'=any(a)),'35 including neighbours is full';
 -- A group at the inclusive right edge raises the applicable person limit.
 update public.reservations set people=25 where id='test-arrival-after';
 update public.reservations set people=9 where id='test-arrival-a';
 select available_times into a from public.reservation_calendar_arrivals(d,d,1);
 assert '18:00'=any(a),'44 including a neighbouring group of 25 permits one more';
 select available_times into a from public.reservation_calendar_arrivals(d,d,2);
 assert not ('18:00'=any(a)),'44 plus two exceeds large-group limit';
 update public.reservations set people=10 where id='test-arrival-a';
 select available_times into a from public.reservation_calendar_arrivals(d,d,1);
 assert not ('18:00'=any(a)),'45 including neighbours is full';
 update public.reservations set people=24 where id='test-arrival-after';
 update public.reservations set people=1 where id='test-arrival-a';
 select available_times into a from public.reservation_calendar_arrivals(d,d,1);
 assert not ('18:00'=any(a)),'A group of 24 does not raise the normal limit';
 -- 16 minutes away is outside the window.
 update public.reservations set time='18:16' where id='test-arrival-after';
 select available_times into a from public.reservation_calendar_arrivals(d,d,1);
 assert '18:00'=any(a),'Outside-window rows are excluded';
 -- Reservation-count limit remains per exact selectable half-hour.
 insert into public.reservations(id,date,time,period,people,data,status,source)
 select 'test-arrival-count-'||n,d,'20:00','abend',1,'{}','Offen','Test' from generate_series(1,5) n;
 select available_times into a from public.reservation_calendar_arrivals(d,d,2);
 assert '20:00'=any(a),'Five bookings leave room for a sixth';
 insert into public.reservations(id,date,time,period,people,data,status,source) values ('test-arrival-sixth',d,'20:00','abend',1,'{}','Bestätigt','Test');
 select available_times into a from public.reservation_calendar_arrivals(d,d,1);
 assert not ('20:00'=any(a)),'Six bookings close a slot with only six people';
 update public.reservations set people=25 where id='test-arrival-sixth';
 select available_times into a from public.reservation_calendar_arrivals(d,d,1);
 assert not ('20:00'=any(a)),'Large group does not override six-booking limit';
 update public.reservations set status='Storniert' where id='test-arrival-sixth';
 select available_times into a from public.reservation_calendar_arrivals(d,d,1);
 assert '20:00'=any(a),'Cancellation reopens sixth booking';
 assert not exists(select 1 from public.mail_outbox where reservation_id like 'test-arrival-%');
end $test$;
set local role anon;
select count(*)=88 as public_access,bool_and((select count(*)=6 from jsonb_object_keys(to_jsonb(c)))) as availability_only from public.reservation_calendar_arrivals() c;
rollback;
