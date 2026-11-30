-- 059: GMU (VUK507) kendi faturalama başlangıcı ve sözleşme süresi (yıl).
-- Başlangıç boşsa satışın fatura başlangıcı, o da yoksa satış tarihi kullanılır.
alter table public.crm_sales add column if not exists gmu_start_date date;
alter table public.crm_sales add column if not exists gmu_term_years integer;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'crm_sales_gmu_term_chk') then
    alter table public.crm_sales add constraint crm_sales_gmu_term_chk
      check (gmu_term_years is null or gmu_term_years between 1 and 10);
  end if;
end $$;
