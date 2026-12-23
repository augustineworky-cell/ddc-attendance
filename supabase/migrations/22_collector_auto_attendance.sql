-- Payment Collector HO: a collection visit from the app marks the collector Present. Hours and timing do not matter.
begin;

create or replace function private.col_trg_mark_attendance() returns trigger
language plpgsql security definer set search_path = public, private, pg_temp as $fn$
declare v_at timestamptz := coalesce(new.client_created_at, new.created_at);
begin
  if new.source <> 'app' or not exists (select 1 from private.dash_emp m
       where m.employee_id = new.collector_id and m.location = 'Payment Collector HO' and m.left_on is null) then
    return new;
  end if;
  begin
    insert into public.attendance as a (employee_id, work_date, clock_in_time, clock_in, clock_in_lat, clock_in_lng, status)
    values (new.collector_id, new.visit_date, v_at, (v_at at time zone 'Asia/Kolkata')::time(0), new.lat, new.lng, 'Present')
    on conflict (employee_id, work_date) do update
      set clock_in_time = excluded.clock_in_time, clock_in = excluded.clock_in,
          clock_in_lat = excluded.clock_in_lat, clock_in_lng = excluded.clock_in_lng, status = 'Present'
      where a.clock_in_time is null;
  exception when others then
    raise warning 'attendance not marked for %: %', new.collector_id, sqlerrm;  -- never lose the visit
  end;
  return new;
end
$fn$;

drop trigger if exists col_visits_mark_attendance on private.col_visits;
create trigger col_visits_mark_attendance after insert on private.col_visits
  for each row execute function private.col_trg_mark_attendance();

-- One punch is enough for them (no punch out, no half day).
update private.dash_emp set in_only = true, no_auto_half_day = true
 where location = 'Payment Collector HO' and left_on is null;

-- Never show them as late.
do $mig$
declare
  src text := pg_get_functiondef((select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                                  where n.nspname = 'private' and p.proname = 'dash_daily'));
  old constant text := 'h.in_ts is not null and not h.auto_half';
begin
  if position('Payment Collector HO' in src) > 0 then return; end if;
  if position(old in src) = 0 then raise exception 'dash_daily has changed, nothing was applied'; end if;
  execute replace(src, old, 'h.location is distinct from ''Payment Collector HO'' and ' || old);
end
$mig$;

commit;
