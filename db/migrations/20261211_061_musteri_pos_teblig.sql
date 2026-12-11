-- 061: Firma bazında EFT-POS / 507 seçimi. Satışı/teklifi olmayan (entegrasyondaki) firmalarda da raporlanabilsin.
alter table public.musteriler add column if not exists pos_teblig text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'musteriler_pos_teblig_chk') then
    alter table public.musteriler add constraint musteriler_pos_teblig_chk
      check (pos_teblig is null or pos_teblig in ('eft_pos', 'vuk507', 'both'));
  end if;
end $$;

create index if not exists musteriler_pos_teblig_idx on public.musteriler (pos_teblig);
