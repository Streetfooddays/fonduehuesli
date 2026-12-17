-- Team-only voucher lifecycle, handled by the authenticated voucher-documents function.
-- Keep issued numbers, documents and sent mail intact when an order is deleted.
alter table public.voucher_documents
  add column paid_at timestamptz,
  add column redeemed_numbers text[] not null default '{}',
  add column deleted_at timestamptz,
  add column status_revision integer not null default 0 check (status_revision >= 0),
  add column status_updated_at timestamptz,
  add column status_updated_by uuid;
