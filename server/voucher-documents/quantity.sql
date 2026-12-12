alter table public.voucher_documents
  add column quantity integer not null default 1 check (quantity between 1 and 100),
  add column voucher_numbers text[] not null default '{}',
  add column reply_subject text,
  add column reply_text text;
create or replace function public.issue_voucher(p_id uuid, p_user uuid, p_data jsonb)
returns public.voucher_documents
language plpgsql
security invoker
set search_path = ''
as $$
declare
  existing public.voucher_documents;
  today date := (now() at time zone 'Europe/Zurich')::date;
  yr integer := extract(year from today)::integer;
  next_serial integer;
  suffix text;
  quantity integer := coalesce((p_data->>'quantity')::integer, 1);
  numbers text[];
begin
  if quantity < 1 or quantity > 100 or (p_data->>'amount_cents')::bigint * quantity > 99999999 then
    raise exception 'Invalid voucher quantity or total';
  end if;
  p_data := p_data || jsonb_build_object('quantity', quantity);
  -- Preview retries and concurrent issues are serialized before assigning a number.
  perform pg_catalog.pg_advisory_xact_lock(40260319);
  select * into existing from public.voucher_documents where id = p_id;
  if found then
    if existing.issued_by <> p_user or jsonb_build_object(
      'name', existing.name, 'street', existing.street, 'building', existing.building,
      'postcode', existing.postcode, 'city', existing.city, 'email', existing.email,
      'note', existing.note, 'amount_cents', existing.amount_cents, 'quantity', existing.quantity
    ) <> p_data then
      raise exception 'Voucher request already used';
    end if;
    return existing;
  end if;

  select greatest(coalesce(max(serial), 0), case when yr = 2026 then 26 else 0 end) + 1
    into next_serial from public.voucher_documents where fiscal_year = yr;
  select array_agg(right(yr::text, 2) || '_' || lpad(n::text, greatest(3, length(n::text)), '0') order by n) into numbers
    from generate_series(next_serial, next_serial + quantity - 1) n;
  suffix := lpad(next_serial::text, greatest(3, length(next_serial::text)), '0');
  insert into public.voucher_documents (
    id, issued_by, issued_on, due_on, fiscal_year, serial, voucher_no, invoice_no,
    name, street, building, postcode, city, email, note, amount_cents, quantity, voucher_numbers
  ) values (
    p_id, p_user, today, today + 14, yr, next_serial + quantity - 1, right(yr::text, 2) || '_' || suffix,
    'RE-GS-' || yr || '-' || suffix, p_data->>'name', p_data->>'street', p_data->>'building',
    p_data->>'postcode', p_data->>'city', p_data->>'email', p_data->>'note', (p_data->>'amount_cents')::integer, quantity, numbers
  ) returning * into existing;
  return existing;
end;
$$;
