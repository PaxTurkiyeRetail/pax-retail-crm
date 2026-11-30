-- 060: Teklifte VUK507 GMU (yıllık, cihaz başı). Teklif kazanılınca satışa (058/059) kopyalanır.
alter table public.quotes add column if not exists gmu_unit_price numeric(14,2);
alter table public.quotes add column if not exists gmu_currency text;
alter table public.quotes add column if not exists gmu_term_years integer;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'quotes_gmu_currency_chk') then
    alter table public.quotes add constraint quotes_gmu_currency_chk
      check (gmu_currency is null or gmu_currency in ('USD', 'TRY', 'EUR'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'quotes_gmu_term_chk') then
    alter table public.quotes add constraint quotes_gmu_term_chk
      check (gmu_term_years is null or gmu_term_years between 1 and 10);
  end if;
end $$;
