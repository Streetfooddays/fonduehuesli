-- Existing invoices, original due dates and payment/dispatch status remain unchanged.
alter table public.no_show_invoices
  add column if not exists reminder_state text not null default 'none'
    check (reminder_state in ('none','sending','sent','failed','uncertain')),
  add column if not exists reminder_attempt integer not null default 0
    check (reminder_attempt >= 0),
  add column if not exists reminder_count integer not null default 0
    check (reminder_count >= 0),
  add column if not exists last_reminded_at timestamptz,
  add column if not exists reminder_due_on date,
  add column if not exists reminder_copy boolean not null default false;
