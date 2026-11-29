begin;
do $test$
declare d date; a text[];
begin
 select c.date into d from public.reservation_calendar() c where c.bookable and c.date>current_date and not exists(select 1 from public.reservations r where r.date=c.date) limit 1;
 assert d is not null,'Need a free future day';
 insert into public.reservations(id,date,time,period,people,data,status,source) values
 ('test-arrival-a',d,'18:00','abend',20,'{}','Bestätigt','Test'),
 ('test-arrival-b',d,'18:00','abend',14,'{}','Offen','Test'),
 ('test-arrival-c',d,'18:15','abend',25,'{}','Rückfrage nötig','Test'),
 ('test-arrival-d',d,'18:15','abend',19,'{}','Bestätigt','Test'),
 ('test-arrival-cancelled',d,'18:00','abend',100,'{}','Storniert','Test'),
 ('test-arrival-waiting',d,'18:00','abend',100,'{}','Warteliste','Test');
 insert into public.reservations(id,date,time,period,people,data,status,source,deleted_at) values
 ('test-arrival-deleted',d,'18:00','abend',100,'{}','Bestätigt','Test',now());
 select available_times into a from public.reservation_calendar_arrivals(d,d,1);
 assert '18:00'=any(a),'34 plus one fits normal limit';
 assert '18:15'=any(a),'44 plus one fits large-group limit';
 select available_times into a from public.reservation_calendar_arrivals(d,d,2);
 assert not ('18:00'=any(a)),'34 plus two exceeds normal limit';
 assert not ('18:15'=any(a)),'44 plus two exceeds large-group limit';
 assert '18:30'=any(a),'Other arrival times remain independent';
 update public.reservations set people=15 where id='test-arrival-b';
 update public.reservations set people=20 where id='test-arrival-d';
 select available_times into a from public.reservation_calendar_arrivals(d,d,1);
 assert not ('18:00'=any(a)),'35 is full without a large group';
 assert not ('18:15'=any(a)),'45 is full with a large group';
 update public.reservations set people=24 where id='test-arrival-c';
 update public.reservations set people=11 where id='test-arrival-d';
 select available_times into a from public.reservation_calendar_arrivals(d,d,1);
 assert not ('18:15'=any(a)),'Group of 24 does not raise the normal limit';
 update public.reservations set people=25 where id='test-arrival-c';
 select available_times into a from public.reservation_calendar_arrivals(d,d,9);
 assert '18:15'=any(a),'Existing group of 25 raises the limit to 45';
 select available_times into a from public.reservation_calendar_arrivals(d,d,10);
 assert not ('18:15'=any(a)),'Group size must fit remaining capacity';
 insert into public.reservations(id,date,time,period,people,data,status,source)
 select 'test-arrival-count-'||n,d,'19:00','abend',1,'{}','Offen','Test' from generate_series(1,5) n;
 select available_times into a from public.reservation_calendar_arrivals(d,d,2);
 assert '19:00'=any(a),'Five bookings leave room for a sixth';
 insert into public.reservations(id,date,time,period,people,data,status,source) values ('test-arrival-sixth',d,'19:00','abend',1,'{}','Bestätigt','Test');
 select available_times into a from public.reservation_calendar_arrivals(d,d,1);
 assert not ('19:00'=any(a)),'Six bookings close a slot even with only six people';
 update public.reservations set people=25 where id='test-arrival-sixth';
 select available_times into a from public.reservation_calendar_arrivals(d,d,1);
 assert not ('19:00'=any(a)),'Large group does not override six-booking limit';
 update public.reservations set status='Storniert' where id='test-arrival-sixth';
 select available_times into a from public.reservation_calendar_arrivals(d,d,1);
 assert '19:00'=any(a),'Cancellation reopens the sixth booking';
 assert not exists(select 1 from public.mail_outbox where reservation_id like 'test-arrival-%');
end $test$;
set local role anon;
select count(*)=88 as public_access,bool_and((select count(*)=6 from jsonb_object_keys(to_jsonb(c)))) as availability_only from public.reservation_calendar_arrivals() c;
rollback;
