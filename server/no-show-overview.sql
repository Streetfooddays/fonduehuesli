-- Preserve every existing invoice, its first dispatch time and its original PDF.
alter table public.no_show_invoices
  add column if not exists payment_status text not null default 'unknown'
    check (payment_status in ('unknown','open','paid')),
  add column if not exists paid_at timestamptz,
  add column if not exists resend_state text not null default 'none'
    check (resend_state in ('none','sending','sent','failed','uncertain')),
  add column if not exists resend_attempt integer not null default 0
    check (resend_attempt >= 0),
  add column if not exists last_resent_at timestamptz,
  add column if not exists resend_copy boolean not null default false;
