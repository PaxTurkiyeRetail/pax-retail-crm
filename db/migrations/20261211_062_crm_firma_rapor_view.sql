-- 062: crm_firma_rapor — raporların TEK ortak firma kaynağı.
-- Account, iş kolu, roller, iki faz hattı (satış 25 / entegrasyon 14), durum bayrakları ve
-- künye alanları burada bir kez hesaplanır; raporlar kendi join/eşik mantığını yazmaz.
-- Kurallar:
--   * Roller yalnız organization_roles'tan (customer_type değil).
--   * Entegrasyon fazı yalnız 1..14 aralığında geçerli; dışındaki eski numara
--     entegrasyon_faz_no = null + entegrasyon_faz_gecersiz = true olarak işaretlenir.
--   * Satış fazı yalnız 1..25 aralığında geçerli.
--   * "Tamamlandı" eşikleri migration 037 ile aynı (iş ortağı >= 10, müşteri >= 24).
-- Salt okunur görünüm; veri yazmaz.

create or replace view public.crm_firma_rapor as
with roller as (
  select customer_id,
         bool_or(role_key = 'customer' and is_active)         as musteri_rolu,
         bool_or(role_key = 'business_partner' and is_active) as is_ortagi_rolu
  from public.organization_roles
  group by customer_id
),
faz as (
  select customer_id,
         max(active_phase_no) filter (where context_key = 'business_partner') as ham_ortak_faz,
         max(active_phase_no) filter (where context_key = 'customer')         as ham_musteri_faz
  from public.organization_pipeline_states
  group by customer_id
),
liste as (
  select distinct on (musteri_id) musteri_id, kategori
  from public.crm_musteri_listesi
  where is_active
  order by musteri_id, updated_at desc nulls last
)
select
  m.id                                        as customer_id,
  btrim(m.musteri)                            as musteri,
  nullif(btrim(m.is_kolu), '')                as is_kolu,
  coalesce(nullif(btrim(m.sorumlu), ''), 'Havuz Account') as account,
  m.owner_user_id,
  (btrim(coalesce(m.sorumlu, '')) in ('', 'Havuz Account', 'İş Ortakları', 'Yemek Kartları')) as account_grup,
  coalesce(r.musteri_rolu, false)             as musteri_rolu,
  coalesce(r.is_ortagi_rolu, false)           as is_ortagi_rolu,
  coalesce(m.integration_enabled, false)      as entegrasyon_acik,
  case when f.ham_musteri_faz between 1 and 25 then f.ham_musteri_faz end as satis_faz_no,
  (select ft.asama_adi from public.faz_tanimlari ft where ft.faz_no = f.ham_musteri_faz and f.ham_musteri_faz between 1 and 25) as satis_faz_adi,
  case when f.ham_ortak_faz between 1 and 14 then f.ham_ortak_faz end   as entegrasyon_faz_no,
  (select ft.asama_adi from public.is_ortagi_faz_tanimlari ft where ft.faz_no = f.ham_ortak_faz and f.ham_ortak_faz between 1 and 14) as entegrasyon_faz_adi,
  (f.ham_ortak_faz is not null and f.ham_ortak_faz not between 1 and 14)   as entegrasyon_faz_gecersiz,
  coalesce(f.ham_ortak_faz between 10 and 14, false)                        as entegrasyon_tamamlandi,
  coalesce(f.ham_musteri_faz between 24 and 25, false)                      as satis_rollout,
  l.kategori                                  as liste_kategori,
  m.pos_teblig,
  m.sektor
from public.musteriler m
left join roller r on r.customer_id = m.id
left join faz    f on f.customer_id = m.id
left join liste  l on l.musteri_id  = m.id;

comment on view public.crm_firma_rapor is
  'Raporların tek ortak firma kaynağı (account, iş kolu, roller, satış+entegrasyon fazı, durum). Migration 062.';
