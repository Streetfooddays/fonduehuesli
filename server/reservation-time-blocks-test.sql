begin;
do $test$
declare uid uuid; d date; r public.reservation_time_blocks; a text[]; denied boolean;
begin
 select t.user_id into uid from public.team_members t join auth.users u on u.id=t.user_id where t.active and u.email_confirmed_at is not null limit 1;
 assert uid is not null,'Verified team member required';
 select c.date into d from public.reservation_calendar() c where c.bookable and c.date>current_date and not exists(select 1 from public.reservations b where b.date=c.date) and not exists(select 1 from public.reservation_time_blocks b where b.date=c.date) limit 1;
 assert d is not null,'Free future date required';
 perform set_config('request.jwt.claims','{}',true);
 denied:=false;begin perform public.save_calendar_time_block(jsonb_build_object('date',d,'time','18:00','blocked',true,'revision',0));exception when insufficient_privilege then denied:=true;end;
 assert denied,'Anonymous users cannot block times';
 perform set_config('request.jwt.claims',jsonb_build_object('sub',uid,'role','authenticated')::text,true);
 select * into r from public.save_calendar_time_block(jsonb_build_object('date',d,'time','18:00','blocked',true,'revision',0));
 assert r.blocked and r.revision=1,'Team can block a single slot';
 select available_times into a from public.reservation_calendar_arrivals(d,d,1);
 assert not ('18:00'=any(a)),'Manual block removes public choice';
 assert '18:30'=any(a),'Neighbouring half hour remains available';
 denied:=false;begin perform public.save_calendar_time_block(jsonb_build_object('date',d,'time','18:00','blocked',false,'revision',0));exception when serialization_failure then denied:=true;end;
 assert denied,'Stale edits cannot overwrite another team member';
 denied:=false;begin perform public.save_calendar_time_block(jsonb_build_object('date',d,'time','18:15','blocked',true,'revision',0));exception when invalid_parameter_value then denied:=true;end;
 assert denied,'Only supported half-hour slots can be blocked';
 select * into r from public.save_calendar_time_block(jsonb_build_object('date',d,'time','18:00','blocked',false,'revision',1));
 assert not r.blocked and r.revision=2,'Slot can be reopened';
 select available_times into a from public.reservation_calendar_arrivals(d,d,1);
 assert '18:00'=any(a),'Reopened choice returns';
 -- Manual reopening cannot bypass the existing person limit.
 insert into public.reservations(id,date,time,period,people,data,status,source) values
 ('test-time-block-a',d,'18:00','abend',20,'{}','Bestätigt','Test'),
 ('test-time-block-b',d,'18:00','abend',15,'{}','Bestätigt','Test');
 select available_times into a from public.reservation_calendar_arrivals(d,d,1);
 assert not ('18:00'=any(a)),'Capacity rules remain active';
 assert (select count(*)=2 from public.reservations where id like 'test-time-block-%'),'Existing bookings remain unchanged';
 assert not has_table_privilege('anon','public.reservation_time_blocks','SELECT'),'Private manual block rows are not public';
 assert not has_function_privilege('anon','public.save_calendar_time_block(jsonb)','EXECUTE'),'No anonymous write RPC';
end $test$;
rollback;
