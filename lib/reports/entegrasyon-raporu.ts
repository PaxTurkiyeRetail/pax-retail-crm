import 'server-only';
import { db } from '@/lib/db';
import { resolveDepartmentFilter, type Department } from '@/lib/departments';

// Entegrasyon Raporu — entegrasyon yeteneği açık tüm firmaların (müşteri veya
// iş ortağı) hangi fazda olduğunu ve son aktivite notunu tek ekranda gösterir.
// Kaynak: `crm_entegrasyon_durumu` görünümü (migration 037) — Canlı Ekran'ın entegrasyon
// sayacıyla AYNI tanım (altın kural 17): iş ortağı → iş ortağı fazı, son müşteri → müşteri
// fazı; "tamamlandı" eşiği de oradan (iş ortağı >=10, müşteri >=24). Son not, firmanın KENDİ
// bağlamındaki (`entegrasyon_modeli`ne göre) en son pipeline olayından — 16.09 öncesi bu satır
// her firma için sabit `business_partner` bağlamına bakıyordu; son müşterilerin notu hiç
// gelmiyordu (aynı kök sebep, aynı düzeltme).

export type EntegrasyonRaporuRow = {
  customerId: string;
  musteri: string;
  isKolu: string | null;
  mevcutPosSayisi: number | null;
  entegrasyonModeli: string;
  aktifFazNo: number | null;
  aktifFazAdi: string | null;
  entegrasyonTamamlandi: boolean;
  sonNot: string | null;
  sonEventTarihi: string | null;
  posTeblig: string | null;
  inIntegration: boolean;
};

export type EntegrasyonRaporuPayload = {
  filters: { isKolu: string };
  summary: { total: number };
  rows: EntegrasyonRaporuRow[];
  isKoluOptions: string[];
  /** Kullanıcının izinli departmanları; null = hepsi. */
  allowedDepartments: Department[] | null;
};

function cleanText(value: unknown) {
  const text = String(value ?? '').trim();
  return text || null;
}

export async function buildEntegrasyonRaporu(options?: { isKolu?: string; allowedDepartments?: Department[] | null }): Promise<EntegrasyonRaporuPayload> {
  const allowedDepartments = options?.allowedDepartments ?? null;
  // Sunucu tarafında zorla: izinsiz departman istense de kullanıcının departmanlarına daralır.
  const deptFilter: string[] | null = resolveDepartmentFilter(options?.isKolu, allowedDepartments);
  const isKolu = deptFilter?.length === 1 ? deptFilter[0] : '';

  const result = await db.query(
    `
      select
        d.customer_id::text as customer_id,
        d.musteri,
        d.is_kolu,
        k.mevcut_pos_sayisi,
        case when d.is_ortagi_rolu then 'İş Ortağı' else 'Müşteri (Kendi Entegrasyonu)' end as entegrasyon_modeli,
        d.aktif_faz_no,
        d.aktif_faz_adi,
        d.entegrasyon_tamamlandi,
        pe.notlar as son_not,
        pe.created_at as son_event_tarihi,
        m.pos_teblig,
        true as in_integration
      from public.crm_entegrasyon_durumu d
      left join public.musteriler m on m.id = d.customer_id
      left join public.musteri_kunye_v2 k on k.musteri_id = d.customer_id
      left join lateral (
        select pe_1.notlar, pe_1.created_at
        from public.pipeline_eventleri pe_1
        where pe_1.musteri_id = d.customer_id and pe_1.activity_context = d.aktif_baglam
        order by pe_1.created_at desc
        limit 1
      ) pe on true
      union all
      -- EFT-POS / 507 firms outside the integration view (not Bank): their current phase + last note.
      select
        m.id::text, m.musteri, m.is_kolu, k.mevcut_pos_sayisi,
        case when m.customer_type = 'business_partner' then 'İş Ortağı' else 'Müşteri' end,
        v.aktif_faz_no, v.aktif_faz_adi, false,
        pe.notlar, pe.created_at, m.pos_teblig, false
      from public.musteriler m
      left join public.vw_crm_musteriler v on v.musteri_id = m.id
      left join public.musteri_kunye_v2 k on k.musteri_id = m.id
      left join lateral (
        select pe_1.notlar, pe_1.created_at from public.pipeline_eventleri pe_1
        where pe_1.musteri_id = m.id order by pe_1.created_at desc limit 1
      ) pe on true
      where m.pos_teblig is not null
        and coalesce(m.is_kolu, '') !~* 'bank'
        and not exists (select 1 from public.crm_entegrasyon_durumu d2 where d2.customer_id = m.id)
      order by 2 asc
    `,
  );

  const allRows = result.rows as any[];
  const isKoluOptions = Array.from(
    new Set(allRows.map((row) => String(row.is_kolu ?? '').trim()).filter(Boolean)),
  ).sort((a, b) => a.localeCompare(b, 'tr'));

  const rows: EntegrasyonRaporuRow[] = allRows
    .filter((row) => !deptFilter || deptFilter.includes(String(row.is_kolu ?? '').trim()))
    .map((row) => ({
      customerId: String(row.customer_id),
      musteri: String(row.musteri ?? '').trim(),
      isKolu: cleanText(row.is_kolu),
      mevcutPosSayisi: row.mevcut_pos_sayisi == null ? null : Number(row.mevcut_pos_sayisi),
      entegrasyonModeli: String(row.entegrasyon_modeli),
      aktifFazNo: row.aktif_faz_no != null ? Number(row.aktif_faz_no) : null,
      aktifFazAdi: cleanText(row.aktif_faz_adi),
      entegrasyonTamamlandi: row.entegrasyon_tamamlandi === true,
      sonNot: cleanText(row.son_not),
      sonEventTarihi: row.son_event_tarihi ? new Date(row.son_event_tarihi).toISOString() : null,
      posTeblig: cleanText(row.pos_teblig),
      inIntegration: row.in_integration === true,
    }));

  return {
    filters: { isKolu },
    summary: { total: rows.length },
    rows,
    isKoluOptions: allowedDepartments
      ? isKoluOptions.filter((o) => (allowedDepartments as string[]).includes(o))
      : isKoluOptions,
    allowedDepartments,
  };
}
