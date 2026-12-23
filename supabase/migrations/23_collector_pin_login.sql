-- PIN-only login for the Payment Collector HO staff.
-- First use: the PIN alone signs them in and ties it to that phone (works once, within 3 days).
-- After that the normal "Welcome back" PIN screen is used, which only works on that phone.
-- Running this file shows the new PINs. Running it again replaces them.
begin;

create table if not exists private.collector_pins (
  employee_id text primary key references public.employees(employee_id) on delete cascade,
  pin_hash text not null,
  expires_at timestamptz not null,
  claimed_at timestamptz
);
create table if not exists private.collector_pin_fails (at timestamptz not null default now());

-- New PIN for one collector (also use this for a new phone or a locked PIN).
create or replace function private.collector_pin_reset(p_emp text) returns text
language plpgsql security definer set search_path = public, private, extensions as $fn$
declare v_pin text; b bytea;
begin
  if not exists (select 1 from private.dash_emp where employee_id = p_emp and location = 'Payment Collector HO' and left_on is null) then
    raise exception 'NOT_A_COLLECTOR';
  end if;
  loop
    b := gen_random_bytes(2);
    v_pin := lpad(((get_byte(b,0) * 256 + get_byte(b,1)) % 10000)::text, 4, '0');
    exit when not private.pin_is_weak(v_pin)
      and not exists (select 1 from private.collector_pins c where c.employee_id <> p_emp and c.pin_hash = crypt(v_pin, c.pin_hash));
  end loop;
  update private.devices set revoked_at = now() where employee_id = p_emp and revoked_at is null;
  insert into private.collector_pins values (p_emp, crypt(v_pin, gen_salt('bf')), now() + interval '3 days', null)
  on conflict (employee_id) do update set pin_hash = excluded.pin_hash, expires_at = excluded.expires_at, claimed_at = null;
  delete from private.collector_pin_fails;
  return v_pin;
end $fn$;

create or replace function public.app_collector_pin_first(p_pin text, p_label text default null) returns json
language plpgsql security definer set search_path = public, private, extensions as $fn$
declare c private.collector_pins; v_secret text := encode(gen_random_bytes(32), 'hex'); v_session json;
begin
  perform pg_advisory_xact_lock(hashtext('collector_pin'));
  -- Few guesses on purpose: there are only 10,000 PINs.
  if (select count(*) from private.collector_pin_fails where at > now() - interval '24 hours') >= 15 then
    return json_build_object('status', 'LOCKED');
  end if;
  select * into c from private.collector_pins p
   where p.claimed_at is null and p.expires_at > now() and p_pin ~ '^[0-9]{4}$' and p.pin_hash = crypt(p_pin, p.pin_hash);
  if c.employee_id is null then
    insert into private.collector_pin_fails default values;
    return json_build_object('status', 'INVALID_PIN');
  end if;
  v_session := private.create_session(c.employee_id);
  if v_session->>'status' <> 'SUCCESS' then return v_session; end if;
  insert into private.devices (employee_id, secret_hash, pin_hash, label)
  values (c.employee_id, digest(v_secret, 'sha256'), c.pin_hash, left(p_label, 80));
  update private.collector_pins set claimed_at = now() where employee_id = c.employee_id;
  insert into public.audit_log (employee_id, action, details)
  values (c.employee_id, 'collector_pin_first_login', jsonb_build_object('label', left(p_label, 80)));
  return (v_session::jsonb || jsonb_build_object('device_secret', v_secret))::json;
end $fn$;

revoke all on private.collector_pins, private.collector_pin_fails from public, anon, authenticated;
revoke execute on function private.collector_pin_reset(text) from public, anon, authenticated;
revoke execute on function public.app_collector_pin_first(text, text) from public;
grant execute on function public.app_collector_pin_first(text, text) to anon, authenticated;

commit;

select e.employee_id, e.name, private.collector_pin_reset(e.employee_id) as pin
  from public.employees e join private.dash_emp m on m.employee_id = e.employee_id
 where m.location = 'Payment Collector HO' and m.left_on is null and e.status = 'Active'
 order by e.name;
