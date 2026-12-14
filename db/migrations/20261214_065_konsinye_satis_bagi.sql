-- 065: Konsinye → Satış bağı. "Satışa Çevir" gerçek satış kaydı açar; cihaz hangi satışla
-- kapandığını tutar. Satış kaydı ve cihaz güncellemesi aynı işlemde yapılır (route).
alter table public.crm_consignments add column if not exists sale_id uuid references public.crm_sales(id);
create index if not exists crm_consignments_sale_id_idx on public.crm_consignments (sale_id) where sale_id is not null;
