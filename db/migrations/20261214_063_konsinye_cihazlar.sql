-- 063: Konsinye cihaz takibi — müşteriye konsinye bırakılan her cihaz bir satır (seri no bazında).
-- Kimde hangi cihaz var, kaç adet, süresi ne zaman doluyor raporlanır. Yalnız ekleme; veri silinmez
-- (iade / satışa dönüş durum alanıyla işaretlenir).

create table if not exists public.crm_consignments (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.musteriler(id),
  model text not null,
  serial_no text not null,
  consignment_date date not null,
  duration_days integer not null check (duration_days > 0 and duration_days <= 3650),
  contact_name text,
  contact_gsm text,
  status text not null default 'active' check (status in ('active', 'returned', 'sold')),
  closed_date date,
  note text,
  created_by uuid,
  created_by_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Aynı seri no aynı anda yalnız bir müşteride "müşteride" durumunda olabilir.
create unique index if not exists crm_consignments_active_serial_uq
  on public.crm_consignments (upper(btrim(serial_no))) where status = 'active';
create index if not exists crm_consignments_customer_idx on public.crm_consignments (customer_id);
create index if not exists crm_consignments_status_idx on public.crm_consignments (status);

comment on table public.crm_consignments is
  'Konsinye cihazlar (seri no bazında). Durum: active=müşteride, returned=iade alındı, sold=satışa döndü. Migration 063.';
