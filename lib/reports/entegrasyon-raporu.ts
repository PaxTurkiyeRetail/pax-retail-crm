import 'server-only';
import { db } from '@/lib/db';
import { resolveDepartmentFilter, type Department } from '@/lib/departments';
import { INTEGRATION_DEVICE_SERVICE_KEYS } from '@/lib/sales/service-invoices-shared';
import { computeDurum, type DurumKey } from './entegrasyon-durum';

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
  accountManager: string | null;
  inIntegration: boolean;
  /** Son faturalı aydaki KasaPOS cihaz adedi (Hizmet Faturaları). 0 = hiç faturalanmadı. */
  faturaliCihaz: number;
  sonFaturaAyi: string | null;
  durum: DurumKey;
  testSatisi: boolean;
  canli: boolean;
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
        -- Bu raporda faz her zaman ENTEGRASYON hattından (14 fazlık iş ortağı fazları) gelir;
        -- müşteri modelindeki firmanın satış (25 fazlık) fazı burada gösterilmez.
        ef.faz_no as aktif_faz_no,
        (select ft.asama_adi from public.is_ortagi_faz_tanimlari ft where ft.faz_no = ef.faz_no) as aktif_faz_adi,
        d.entegrasyon_tamamlandi,
        pe.notlar as son_not,
        pe.created_at as son_event_tarihi,
        m.pos_teblig,
        m.sorumlu as account_manager,
        d.is_ortagi_rolu,
        fa.adet as faturali_cihaz,
        fa.ay as son_fatura_ayi,
        true as in_integration
      from public.crm_entegrasyon_durumu d
      left join public.musteriler m on m.id = d.customer_id
      left join public.musteri_kunye_v2 k on k.musteri_id = d.customer_id
      left join lateral (
        select max(ops.active_phase_no) as faz_no
        from public.organization_pipeline_states ops
        where ops.customer_id = d.customer_id and ops.context_key = 'business_partner'
      ) ef on true
      left join lateral (
        select pe_1.notlar, pe_1.created_at
        from public.pipeline_eventleri pe_1
        where pe_1.musteri_id = d.customer_id and pe_1.activity_context = d.aktif_baglam
        order by pe_1.created_at desc
        limit 1
      ) pe on true
      left join lateral (
        select s.period_month as ay, sum(i.quantity)::int as adet
        from public.crm_service_invoices s
        join public.crm_service_invoice_items i on i.invoice_id = s.id
        where s.customer_id = d.customer_id and s.status = 'active'
          and (lower(btrim(i.service_key)) = any($1::text[]) or lower(btrim(i.service_label)) = any($1::text[]))
        group by s.period_month
        order by s.period_month desc
        limit 1
      ) fa on true
      where coalesce(btrim(d.is_kolu), '') <> 'Bank' -- bankalar KasaPOS entegrasyon raporunda yer almaz
      order by d.musteri asc
    `,
    [[...INTEGRATION_DEVICE_SERVICE_KEYS]],
  );

  const allRows = result.rows as any[];
  const isKoluOptions = Array.from(
    new Set(allRows.map((row) => String(row.is_kolu ?? '').trim()).filter(Boolean)),
  ).sort((a, b) => a.localeCompare(b, 'tr'));

  const rows: EntegrasyonRaporuRow[] = allRows
    .filter((row) => !deptFilter || deptFilter.includes(String(row.is_kolu ?? '').trim()))
    .map((row) => {
      const faturaliCihaz = row.faturali_cihaz == null ? 0 : Number(row.faturali_cihaz);
      const aktifFazNo = row.aktif_faz_no != null ? Number(row.aktif_faz_no) : null;
      const d = computeDurum({
        isOrtagi: true, // faz her zaman entegrasyon hattından

        fazNo: aktifFazNo,
        // müşteri modelinde görünümün bayrağı satış fazına (>=24) bakar; burada entegrasyon fazı esas
        tamamlandiFlag: row.is_ortagi_rolu === true && row.entegrasyon_tamamlandi === true,
        faturaliCihaz,
      });
      return {
      customerId: String(row.customer_id),
      musteri: String(row.musteri ?? '').trim(),
      isKolu: cleanText(row.is_kolu),
      mevcutPosSayisi: row.mevcut_pos_sayisi == null ? null : Number(row.mevcut_pos_sayisi),
      entegrasyonModeli: String(row.entegrasyon_modeli),
      aktifFazNo,
      aktifFazAdi: cleanText(row.aktif_faz_adi),
      entegrasyonTamamlandi: d.tamamlandi,
      sonNot: cleanText(row.son_not),
      sonEventTarihi: row.son_event_tarihi ? new Date(row.son_event_tarihi).toISOString() : null,
      posTeblig: cleanText(row.pos_teblig),
      accountManager: cleanText(row.account_manager),
      inIntegration: row.in_integration === true,
      faturaliCihaz,
      sonFaturaAyi: row.son_fatura_ayi ? new Date(row.son_fatura_ayi).toISOString().slice(0, 7) : null,
      durum: d.durum,
      testSatisi: d.testSatisi,
      canli: d.canli,
      };
    });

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
