create table public.no_show_invoices (
  id uuid primary key default gen_random_uuid(),
  number bigint generated always as identity unique,
  reservation_id text not null unique references public.reservations(id),
  invoice_no text generated always as ('NS-' || number::text) stored unique,
  reservation_snapshot jsonb not null,
  details jsonb not null,
  document text not null default '',
  state text not null default 'draft' check (state in ('draft','sending','failed','uncertain','sent')),
  revision integer not null default 1,
  created_by uuid not null references auth.users(id),
  sent_at timestamptz,
  sent_copy boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.no_show_invoices enable row level security;
revoke all on public.no_show_invoices from anon, authenticated;
grant all on public.no_show_invoices to service_role;
grant usage, select on sequence public.no_show_invoices_number_seq to service_role;
comment on table public.no_show_invoices is 'No-Show-Rechnungen, ausschliesslich über die authentifizierte no-show Edge Function zugänglich.';
