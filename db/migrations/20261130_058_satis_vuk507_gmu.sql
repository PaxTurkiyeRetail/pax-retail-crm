-- 058: Satışta cihaz tipi (EFT-POS / VUK507) ve VUK507 için yıllık GMU ücreti.
-- GMU fiyatı firmaya göre değişir; satış başına cihaz başı yıllık fiyat olarak tutulur.
alter table public.crm_sales add column if not exists pos_kind text;
alter table public.crm_sales add column if not exists gmu_unit_price numeric(14,2);
alter table public.crm_sales add column if not exists gmu_currency text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'crm_sales_pos_kind_chk') then
    alter table public.crm_sales add constraint crm_sales_pos_kind_chk
      check (pos_kind is null or pos_kind in ('eft_pos', 'vuk507'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'crm_sales_gmu_currency_chk') then
    alter table public.crm_sales add constraint crm_sales_gmu_currency_chk
      check (gmu_currency is null or gmu_currency in ('USD', 'TRY', 'EUR'));
  end if;
end $$;
