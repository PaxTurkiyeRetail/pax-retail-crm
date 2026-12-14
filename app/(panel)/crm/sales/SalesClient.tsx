'use client';

// Satışlar ekranı — SATIŞ kayıtları: kazanılan tekliflerden türeyenler + teklifsiz girilenler.
// Kural (Sinan, 07.09): teklif donmuş belgedir, burada düzenlenen satıştır.
// Cihaz adedi değişince tutar katalog kademesinden yeniden hesaplanır; "anlaşma
// fiyatı" girilirse katalog ezilir (kayıtta "elle" işareti görünür).
// Ciro (Canlı Ekran, Teklif Raporları) aktif satışların toplamıdır.
// Doğrudan satış (Sinan/Furkan, 10.09; migration 027): teklifi olmayan satış buradan "+ Satış Ekle"
// ile girilir (`source='direct'`, teklif no yok). Tutar teklif ekranıyla AYNI motordan hesaplanır
// (ürün + adet → katalog kademesi); istenirse anlaşma fiyatı ezer.
// Satış Kanalı (027): Banka · Direkt Satış · Kanal — Forecast'in parametre listesi; Satış Tipi
// (Satış / Kiralama) ayrı kavramdır, ikisi karıştırılmaz.

import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { safeFetch } from '@/lib/quotes/safe-fetch';
import Link from 'next/link';
import { formatDayShort } from '@/lib/utils';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import SalesReportDownload from '@/components/sales/SalesReportDownload';
import { FilterBar, ScopeLabel } from '@/components/filters/FilterBar';
import { useUrlFilters } from '@/lib/filters/use-url-filters';
import { gmuSchedule } from '@/lib/sales/contract';
import { filtersToQuery, type FilterOption } from '@/lib/filters/schema';
import type { Department } from '@/lib/departments';
import { salesFilterConfig } from '@/lib/quotes/sales-filters';
import { DEFAULT_RENTAL_OPS_STATUS, RENTAL_OPS_STATUSES, rentalOpsLabel } from '@/lib/sales/rental-ops';
import { coerceSaleTypeForProduct, productAllowsSaleType, productUsageSuffix } from '@/lib/quotes/catalog';

/** Tutar tutarlılık uyarılarını (045, engellemez) ekrandaki bilgi satırına çevirir. */
const warningText = (json: any, base?: string | null) => {
  const list = Array.isArray(json?.amount_warnings) ? (json.amount_warnings as string[]) : [];
  const parts = [base, list.length ? `Tutar kontrolü: ${list.join(' ')}` : null].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
};

type SaleRow = {
  id: string;
  /** Teklifsiz satışta null (027). */
  quote_id: string | null;
  customer_id: string;
  musteri: string;
  quote_no: string | null;
  owner_name: string;
  sale_date: string;
  device_count: number;
  amount: number;
  price_source: 'catalog' | 'manual';
  status: 'active' | 'cancelled';
  note: string | null;
  /** Kiralama (08.09): 'rental' tümü kiralama · 'mixed' satış + kiralama. Dönem burada düzenlenir. */
  sale_type: 'sale' | 'rental' | 'mixed';
  rental_start_date: string | null;
  rental_end_date: string | null;
  rental_monthly_amount: number;
  hardware_amount: number;
  quote_device_count: number;
  quote_amount: number;
  updated_at: string | null;
  updated_by: string | null;
  /** Satış kanalı (Banka · Direkt Satış · Kanal) — Forecast listesiyle aynı kaynak (027). */
  sales_channel: string | null;
  /** quote = kazanılan tekliften · direct = teklifsiz girildi (027). */
  source: 'quote' | 'direct';
  /** Kiralama operasyon takibi (045): boş = hazırlık. */
  rental_ops_status?: string | null;
  rental_ops_note?: string | null;
  rental_ops_updated_at?: string | null;
  rental_ops_updated_by?: string | null;
  /** Sözleşme / faturalama (054): boş fatura başlangıcı raporda satış tarihine düşer. */
  billing_start_date?: string | null;
  contract_no?: string | null;
  contract_months?: number | null;
  contract_ended_on?: string | null;
  pos_kind?: string | null;
  gmu_unit_price?: number | null;
  gmu_currency?: string | null;
  gmu_start_date?: string | null;
  gmu_term_years?: number | null;
};

// Sözleşme süresiz: fatura başlangıcından bitiş tarihine (Sözleşmeyi Bitir) kadar her ay devam eder.
// VUK507 (058): yıllık GMU ücreti firmaya göre değişir, cihaz başı satışta girilir.
type ContractForm = { billing: string; no: string; ended: string; posKind: '' | 'eft_pos' | 'vuk507'; gmuPrice: string; gmuCurrency: string; gmuStart: string; gmuYears: string };
const emptyContract = (): ContractForm => ({ billing: '', no: '', ended: '', posKind: '', gmuPrice: '', gmuCurrency: 'TRY', gmuStart: '', gmuYears: '1' });
const contractPayload = (form: ContractForm) => {
  // GMU eklendiyse satış VUK507; eklenmediyse işaretsiz kalır (geçmiş satışlar ayrıştırılmaz).
  const gmu = form.posKind === 'vuk507' && form.gmuPrice.trim() !== '' ? Number(form.gmuPrice.replace(',', '.')) : null;
  return {
    billing_start_date: form.billing || null,
    contract_no: form.no.trim() || null,
    contract_ended_on: form.ended || null,
    pos_kind: form.posKind === 'vuk507' ? 'vuk507' : null,
    gmu_unit_price: gmu != null && Number.isFinite(gmu) ? gmu : null,
    gmu_currency: gmu != null ? form.gmuCurrency || 'USD' : null,
    gmu_start_date: form.posKind === 'vuk507' ? form.gmuStart || null : null,
    gmu_term_years: form.posKind === 'vuk507' && form.gmuYears ? Number(form.gmuYears) : null,
  };
};

type ChannelOption = { value: string; label: string };
type OwnerOption = { id: string | null; name: string };
type CustomerOption = { id: string; musteri: string };
type ProductOption = { id: string; code: string; name: string; product_type: string; is_recurring: boolean; rental_monthly_price: number | null; usage_type?: string };
type NewLine = { uid: string; product_id: string; quantity: string; sale_type: 'sale' | 'rental'; manual_unit_price: string };

const newLine = (): NewLine => ({ uid: Math.random().toString(36).slice(2), product_id: '', quantity: '1', sale_type: 'sale', manual_unit_price: '' });
/** Kanal listede etiketiyle gösterilir ("Direkt Satis" değil "Direkt Satış"); liste dışı değer ham görünür. */
const channelLabel = (channels: ChannelOption[], value: string | null) =>
  (value ? channels.find((channel) => channel.value === value)?.label ?? value : null);
const todayIso = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Istanbul' });

const usd = (value: number) =>
  `$${Number(value ?? 0).toLocaleString('tr-TR', { maximumFractionDigits: 0 })}`;
const fmtDate = formatDayShort;

export default function SalesClient() {
  const [rows, setRows] = useState<SaleRow[]>([]);
  const [summary, setSummary] = useState<{ sale_count: number; amount: number; devices: number; total: number } | null>(null);
  const [ownerOptions, setOwnerOptions] = useState<FilterOption[] | null>(null);
  const [allowedDepartments, setAllowedDepartments] = useState<Department[] | null>(null);
  const [periodLabel, setPeriodLabel] = useState('');
  const [pageInfo, setPageInfo] = useState({ page: 1, pageSize: 100, total: 0 });
  const [canEdit, setCanEdit] = useState(false);
  const [canSeeAll, setCanSeeAll] = useState(false);
  const [canCreate, setCanCreate] = useState(false);
  const [canOverridePrice, setCanOverridePrice] = useState(false);
  const [channels, setChannels] = useState<ChannelOption[]>([]);
  const [loading, setLoading] = useState(true);
  // Filtreler URL'de (FilterBar); satıcı seçenekleri yüklenene kadar URL'deki değer korunur.
  const filterConfig = useMemo(
    () => salesFilterConfig(ownerOptions ?? undefined, { withOwner: canSeeAll || ownerOptions === null }),
    [ownerOptions, canSeeAll],
  );
  const { values: filters } = useUrlFilters(filterConfig, { allowedDepartments });
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const page = Math.max(1, Number(searchParams?.get('page')) || 1);
  const owners = useMemo(() => (ownerOptions ?? []).filter((o) => !o.group).map((o) => o.label), [ownerOptions]);
  const filterQuery = filtersToQuery(filters, filterConfig).toString();
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Düzenleme penceresi
  const [editing, setEditing] = useState<SaleRow | null>(null);
  const [formDevices, setFormDevices] = useState('0');
  const [formManual, setFormManual] = useState('');
  const [formDate, setFormDate] = useState('');
  const [formNote, setFormNote] = useState('');
  const [formChannel, setFormChannel] = useState('');
  const [formOwner, setFormOwner] = useState('');
  const [formRentalStart, setFormRentalStart] = useState('');
  const [formRentalEnd, setFormRentalEnd] = useState('');
  const [formOpsStatus, setFormOpsStatus] = useState<string>(DEFAULT_RENTAL_OPS_STATUS);
  const [formOpsNote, setFormOpsNote] = useState('');
  const [formContract, setFormContract] = useState<ContractForm>(emptyContract());
  const [newContract, setNewContract] = useState<ContractForm>(emptyContract());

  // Yeni (teklifsiz) satış penceresi — 027
  const [creating, setCreating] = useState(false);
  const [options, setOptions] = useState<{ customers: CustomerOption[]; products: ProductOption[]; owners: OwnerOption[] } | null>(null);
  const [newCustomer, setNewCustomer] = useState('');
  const [newDate, setNewDate] = useState(todayIso());
  const [newChannel, setNewChannel] = useState('');
  const [newNote, setNewNote] = useState('');
  const [newAgreed, setNewAgreed] = useState('');
  const [newLines, setNewLines] = useState<NewLine[]>([newLine()]);

  const [cancelling, setCancelling] = useState<SaleRow | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams(filterQuery);
    if (page > 1) params.set('page', String(page));
    const res = await fetch(`/api/sales/list?${params.toString()}`, { cache: 'no-store' });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setMsg(json?.message || 'Satışlar alınamadı.');
      setLoading(false);
      return;
    }
    setRows((json.rows ?? []) as SaleRow[]);
    setSummary(json.summary ?? null);
    setOwnerOptions((json.ownerOptions ?? []) as FilterOption[]);
    setAllowedDepartments((json.allowedDepartments ?? null) as Department[] | null);
    setPeriodLabel(String(json.periodLabel ?? ''));
    setPageInfo({ page: Number(json.page) || 1, pageSize: Number(json.pageSize) || 100, total: Number(json.total) || 0 });
    setCanEdit(Boolean(json.canEdit));
    setCanSeeAll(Boolean(json.canSeeAll));
    setCanCreate(Boolean(json.canCreate));
    setCanOverridePrice(Boolean(json.canOverridePrice));
    setChannels((json.channels ?? []) as ChannelOption[]);
    setLoading(false);
  }, [filterQuery, page]);

  const goPage = (next: number) => {
    const qs = new URLSearchParams(searchParams?.toString() ?? '');
    if (next > 1) qs.set('page', String(next)); else qs.delete('page');
    router.replace(qs.toString() ? `${pathname}?${qs}` : pathname, { scroll: false });
  };
  const pageCount = Math.max(1, Math.ceil(pageInfo.total / pageInfo.pageSize));

  useEffect(() => { void load(); }, [load]);

  const openEdit = (row: SaleRow) => {
    setEditing(row);
    setFormDevices(String(row.device_count ?? 0));
    setFormManual(row.price_source === 'manual' ? String(row.amount ?? '') : '');
    setFormDate(String(row.sale_date ?? '').slice(0, 10));
    setFormNote(row.note ?? '');
    setFormChannel(row.sales_channel ?? '');
    setFormOwner(row.owner_name ?? '');
    setFormRentalStart(String(row.rental_start_date ?? '').slice(0, 10));
    setFormRentalEnd(String(row.rental_end_date ?? '').slice(0, 10));
    setFormOpsStatus(row.rental_ops_status || DEFAULT_RENTAL_OPS_STATUS);
    setFormOpsNote(row.rental_ops_note ?? '');
    setFormContract({
      billing: String(row.billing_start_date ?? '').slice(0, 10),
      no: row.contract_no ?? '',
      ended: String(row.contract_ended_on ?? '').slice(0, 10),
      posKind: row.pos_kind === 'vuk507' ? 'vuk507' : '',
      gmuPrice: row.gmu_unit_price == null ? '' : String(row.gmu_unit_price),
      gmuCurrency: row.gmu_currency || 'USD',
      gmuStart: String(row.gmu_start_date ?? '').slice(0, 10),
      gmuYears: row.gmu_term_years ? String(row.gmu_term_years) : '1',
    });
    setMsg(null);
    if (!options) void loadOptions();
  };

  /** Müşteri / ürün / satışçı listesi (yetkiye göre daraltılmış): hem "+ Satış Ekle" hem Düzenle kullanır. */
  const loadOptions = useCallback(async () => {
    const res = await fetch('/api/sales/options', { cache: 'no-store' });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) { setMsg(json?.message || 'Müşteri ve ürün listesi alınamadı.'); return; }
    setOptions({
      customers: ((json.customers ?? []) as any[]).map((row) => ({ id: String(row.id), musteri: String(row.musteri) })),
      owners: ((json.owners ?? []) as any[]).map((row) => ({ id: row.id ? String(row.id) : null, name: String(row.name) })),
      products: ((json.products ?? []) as any[]).map((row) => ({
        id: String(row.id), code: String(row.code ?? ''), name: String(row.name ?? ''),
        product_type: String(row.product_type ?? 'device'), is_recurring: Boolean(row.is_recurring),
        rental_monthly_price: row.rental_monthly_price == null ? null : Number(row.rental_monthly_price),
        usage_type: String(row.usage_type ?? 'both'),
      })),
    });
  }, []);

  // Konsinye → Satış: /crm/sales?fromConsignment=id1,id2 gelince "+ Satış Ekle" penceresi müşteri ve
  // model başına adetle dolu açılır; fiyat/kanal/tarih/sözleşme kullanıcıdan istenir.
  const [fromConsignment, setFromConsignment] = useState<{ ids: string[]; label: string } | null>(null);
  const consignmentParam = searchParams?.get('fromConsignment') ?? '';
  useEffect(() => {
    if (!consignmentParam) return;
    const ids = consignmentParam.split(',').filter(Boolean);
    let cancelled = false;
    (async () => {
      const [listRes, optRes] = await Promise.all([
        fetch('/api/consignments/list', { cache: 'no-store' }),
        fetch('/api/sales/options', { cache: 'no-store' }),
      ]);
      const list = await listRes.json().catch(() => ({}));
      const opt = await optRes.json().catch(() => ({}));
      if (cancelled) return;
      const qs = new URLSearchParams(searchParams?.toString() ?? '');
      qs.delete('fromConsignment');
      router.replace(qs.toString() ? `${pathname}?${qs}` : pathname, { scroll: false });
      if (!listRes.ok || !optRes.ok) { setMsg(list?.message || opt?.message || 'Konsinye kayıtları alınamadı.'); return; }
      const rows = ((list.rows ?? []) as { id: string; customer_id: string; musteri: string; model: string; status: string }[])
        .filter((r) => ids.includes(r.id) && r.status === 'active');
      if (!rows.length) { setMsg('Seçilen konsinye cihazlar artık müşteride görünmüyor; satışa çevrilecek cihaz yok.'); return; }
      const products = ((opt.products ?? []) as any[]).map((row) => ({
        id: String(row.id), code: String(row.code ?? ''), name: String(row.name ?? ''),
        product_type: String(row.product_type ?? 'device'), is_recurring: Boolean(row.is_recurring),
        rental_monthly_price: row.rental_monthly_price == null ? null : Number(row.rental_monthly_price),
        usage_type: String(row.usage_type ?? 'both'),
      })) as ProductOption[];
      setOptions({
        customers: ((opt.customers ?? []) as any[]).map((row) => ({ id: String(row.id), musteri: String(row.musteri) })),
        owners: ((opt.owners ?? []) as any[]).map((row) => ({ id: row.id ? String(row.id) : null, name: String(row.name) })),
        products,
      });
      const norm = (s: string) => s.toLocaleLowerCase('tr-TR').replace(/[^a-z0-9ğüşöçı]/g, '');
      const counts = new Map<string, number>();
      for (const r of rows) counts.set(r.model, (counts.get(r.model) ?? 0) + 1);
      const unmatched: string[] = [];
      const lines: NewLine[] = [...counts].map(([model, qty]) => {
        const key = norm(model);
        const product = products.find((p) => norm(p.name) === key || norm(p.code) === key)
          ?? products.find((p) => key && (norm(p.name).includes(key) || key.includes(norm(p.name))));
        if (!product) unmatched.push(model);
        return { ...newLine(), product_id: product?.id ?? '', quantity: String(qty) };
      });
      setNewCustomer(rows[0].customer_id); setNewDate(todayIso()); setNewChannel(''); setNewAgreed(''); setNewContract(emptyContract());
      setNewNote(`Konsinyeden satışa: ${[...counts].map(([m, q]) => `${q} x ${m}`).join(', ')}`);
      setNewLines(lines);
      setFromConsignment({ ids: rows.map((r) => r.id), label: `${rows[0].musteri} — ${[...counts].map(([m, q]) => `${q} ${m}`).join(', ')}` });
      setCreating(true);
      setMsg(unmatched.length ? `Katalogda eşleşmeyen model: ${unmatched.join(', ')} — ürünü listeden seçin.` : null);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [consignmentParam]);

  const openCreate = async () => {
    setFromConsignment(null);
    setCreating(true);
    setMsg(null);
    setNewCustomer(''); setNewDate(todayIso()); setNewChannel(''); setNewNote(''); setNewAgreed(''); setNewLines([newLine()]); setNewContract(emptyContract());
    if (!options) await loadOptions();
  };

  async function submitCreate() {
    const lines = newLines
      .filter((line) => line.product_id && Number(line.quantity) > 0)
      .map((line) => ({ product_id: line.product_id, quantity: Math.floor(Number(line.quantity)), sale_type: line.sale_type, manual_unit_price: canOverridePrice && line.sale_type === 'sale' && line.manual_unit_price.trim() !== '' ? Number(line.manual_unit_price) : null }));
    if (lines.some((line) => line.manual_unit_price != null && (!Number.isFinite(line.manual_unit_price) || line.manual_unit_price <= 0))) {
      setMsg('Özel birim fiyat sıfırdan büyük bir sayı olmalıdır.'); return;
    }
    if (!newCustomer) { setMsg('Müşteri seçilmeli.'); return; }
    if (!lines.length) { setMsg('En az bir ürün satırı girilmeli.'); return; }
    if (lines.length > 50) { setMsg('En fazla 50 ürün satırı girilebilir.'); return; }
    if (lines.some((line) => line.quantity > 100000)) { setMsg('Adet en fazla 100.000 olabilir.'); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(newDate)) { setMsg('Satış tarihi seçilmeli.'); return; }
    if (canOverridePrice && newAgreed.trim() !== '' && !(Number(newAgreed) >= 0)) { setMsg('Anlaşma tutarı geçersiz; 0 veya pozitif bir tutar girin.'); return; }
    if (newContract.billing && newContract.ended && newContract.ended < newContract.billing) { setMsg('Sözleşme bitişi fatura başlangıcından önce olamaz.'); return; }
    setBusy(true);
    setMsg(null);
    const res = await safeFetch('/api/sales/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer_id: newCustomer,
        sale_date: newDate,
        sales_channel: newChannel || null,
        note: newNote || null,
        agreed_amount: !canOverridePrice || newAgreed.trim() === '' ? null : Number(newAgreed),
        lines,
        ...contractPayload(newContract),
        consignment_ids: fromConsignment?.ids ?? null,
      }),
    });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setMsg(json?.message || 'Satış kaydı oluşturulamadı.'); return; }
    setCreating(false);
    const consignmentNote = fromConsignment ? ` ${Number(json.consignments_sold ?? 0)} konsinye cihaz "Satışa Döndü" yapıldı.` : '';
    setFromConsignment(null);
    setMsg(warningText(json, `Satış kaydı oluşturuldu.${consignmentNote}`));
    await load();
  }

  async function saveEdit() {
    if (!editing) return;
    setBusy(true);
    setMsg(null);
    const res = await safeFetch('/api/sales/update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sale_id: editing.id,
        device_count: Number(formDevices || 0),
        manual_amount: formManual.trim() === '' ? null : Number(formManual),
        sale_date: formDate || null,
        note: formNote,
        sales_channel: formChannel || null,
        owner_name: formOwner || undefined,
        ...contractPayload(formContract),
        ...(editing.sale_type !== 'sale'
          ? {
            rental_start_date: formRentalStart || null,
            rental_end_date: formRentalEnd || null,
            rental_ops_status: formOpsStatus || null,
            rental_ops_note: formOpsNote,
          }
          : {}),
      }),
    });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setMsg(json?.message || 'Satış güncellenemedi.'); return; }
    setEditing(null);
    setMsg(warningText(json, json?.warning || 'Satış kaydı güncellendi.'));
    await load();
  }

  async function submitCancel(reopen = false) {
    const target = cancelling;
    if (!target) return;
    setBusy(true);
    const res = await safeFetch('/api/sales/cancel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sale_id: target.id, cancel_reason: cancelReason, reopen }),
    });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setMsg(json?.message || 'Satış işlemi tamamlanamadı.'); return; }
    setCancelling(null);
    setCancelReason('');
    setMsg(reopen ? 'Satış yeniden aktif edildi.' : 'Satış iptal edildi.');
    await load();
  }

  const shown = useMemo(() => rows, [rows]);
  const activeRows = shown.filter((row) => row.status === 'active');
  const listDevices = activeRows.reduce((sum, row) => sum + Number(row.device_count ?? 0), 0);

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="pax-hero" style={{ padding: '18px 20px', borderRadius: 18 }}>
        <div style={{ position: 'relative', zIndex: 1, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' }}>
          <div style={{ minWidth: 0 }}>
            <h1 className="pax-hero-title" style={{ fontSize: 28, marginBottom: 4 }}>Satışlar</h1>
            <p className="pax-hero-description">Teklifli ve teklifsiz satışları, cihaz adetlerini ve tutarları yönetin.</p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Link href="/crm/quotes" style={ghostLink}>Teklifler</Link>
            <Link href="/crm/reports/quotes" style={ghostLink}>Teklif raporları</Link>
            {/* Cihaz Satış Raporu (Excel) — dönem (ay/yıl) + satışçı seçilir (Sinan, 21.09). */}
            <SalesReportDownload kind="cihaz" owners={owners} canSeeAll={canSeeAll} buttonStyle={ghostLink} />
            {canCreate ? <button type="button" onClick={() => void openCreate()} style={heroPrimary}>+ Satış ekle</button> : null}
          </div>
        </div>
        <div className="pax-hero-stats" style={{ marginTop: 12, gap: 8 }}>
          <div className="pax-hero-stat" style={heroStat}><div className="pax-hero-stat-label">Satış · {periodLabel || 'Seçili dönem'}</div><div className="pax-hero-stat-value">{(summary?.sale_count ?? 0).toLocaleString('tr-TR')}</div></div>
          <div className="pax-hero-stat" style={heroStat}><div className="pax-hero-stat-label">Ciro · Seçili dönem</div><div className="pax-hero-stat-value">{usd(summary?.amount ?? 0)}</div></div>
          <div className="pax-hero-stat" style={heroStat}><div className="pax-hero-stat-label">Cihaz · Seçili dönem</div><div className="pax-hero-stat-value">{(summary?.devices ?? 0).toLocaleString('tr-TR')}</div></div>
        </div>
      </div>

      {msg ? <div style={{ ...surface, borderColor: 'var(--chip-gold-bd)', background: 'var(--chip-gold-bg)', color: 'var(--chip-gold-color)', fontWeight: 700 }}>{msg}</div> : null}

      <section style={surface}>
        <FilterBar
          config={filterConfig}
          allowedDepartments={allowedDepartments}
          actions={(
            <>
              <button onClick={() => void load()} style={ghostButton} disabled={loading}>{loading ? 'Yükleniyor…' : 'Yenile'}</button>
            </>
          )}
        />
        {!canSeeAll && ownerOptions !== null ? <ScopeLabel className="mt-2" period={periodLabel} owner="Kendi satışlarım" /> : null}
      </section>

      <section style={surface}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 12, flexWrap: 'wrap' }}>
          <h2 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 10, fontSize: 18, fontWeight: 800, letterSpacing: '-.02em', color: 'var(--text)' }}>
            Satış listesi <span style={countBadge}>{pageInfo.total.toLocaleString('tr-TR')}</span>
          </h2>
        </div>
        <div style={{ overflowX: 'auto', border: '1px solid var(--border)', borderRadius: 12 }}>
          <table style={{ width: '100%', minWidth: 0, borderCollapse: 'separate', borderSpacing: 0 }}>
            <thead>
              <tr>
                <th style={tableHead}>Müşteri</th>
                <th style={tableHead}>Teklif</th>
                <th style={tableHead}>Satış Kanalı</th>
                <th style={tableHead}>Satıcı</th>
                <th style={tableHead}>Satış Tarihi</th>
                <th style={tableHead}>Cihaz</th>
                <th style={tableHead}>Tutar</th>
                <th style={tableHead}>Durum</th>
                <th style={tableHead} aria-label="İşlem" />
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={9} style={{ ...tableCell, textAlign: 'center', color: 'var(--text-3)' }}>Yükleniyor…</td></tr>
              ) : shown.length === 0 ? (
                <tr><td colSpan={9} style={{ ...tableCell, textAlign: 'center', color: 'var(--text-3)' }}>
                  Kayıt yok. Bir teklifi &quot;Satışa Dönüştür&quot; ile kapatınca ya da &quot;+ Satış Ekle&quot; ile teklifsiz girince burada görünür.
                </td></tr>
              ) : shown.map((row) => {
                const deviceDiff = row.device_count - row.quote_device_count;
                const amountDiff = Math.round(row.amount) - Math.round(row.quote_amount);
                return (
                  <tr key={row.id} style={{ opacity: row.status === 'active' ? 1 : 0.62 }}>
                    <td style={tableCell}>
                      <Link href={`/crm/${row.customer_id}`} style={{ fontWeight: 800, color: 'var(--text)' }}>{row.musteri}</Link>
                      {row.note ? <div style={{ color: 'var(--text-3)', fontSize: 12, marginTop: 2, maxWidth: 320, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={row.note}>{row.note}</div> : null}
                    </td>
                    <td style={tableCell}>
                      {row.quote_id
                        ? <Link href={`/crm/quotes/${row.quote_id}`} style={{ color: 'var(--text-2)', fontWeight: 700 }}>{row.quote_no}</Link>
                        : <span style={{ ...pillBase, ...pillMuted }}>Teklifsiz</span>}
                    </td>
                    <td style={tableCell}>{channelLabel(channels, row.sales_channel) || <span style={{ color: 'var(--text-3)' }}>—</span>}</td>
                    <td style={tableCell}>{row.owner_name || '—'}</td>
                    <td style={{ ...tableCell, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{fmtDate(row.sale_date)}
                      {row.billing_start_date || row.contract_no ? (
                        <div style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 2 }}>
                          {row.billing_start_date ? `Fatura: ${fmtDate(row.billing_start_date)}` : null}
                          {row.billing_start_date && row.contract_no ? ' · ' : null}
                          {row.contract_no ? `Sözl. ${row.contract_no}` : null}
                          {row.contract_ended_on ? ` · Bitti: ${fmtDate(row.contract_ended_on)}` : null}
                        </div>
                      ) : null}
                    </td>
                    <td style={tableCell}>
                      <b>{Number(row.device_count ?? 0).toLocaleString('tr-TR')}</b>
                      {row.pos_kind === 'vuk507' ? (
                        <div style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 2 }}>
                          VUK507{row.gmu_unit_price != null ? ` · GMU ${Number(row.gmu_unit_price).toLocaleString('tr-TR')} ${row.gmu_currency ?? 'USD'}/yıl` : ''}
                          {(() => {
                            const s = gmuSchedule({ ...row, sale_date: row.sale_date, device_count: Number(row.device_count ?? 0) });
                            return s.next ? ` · yenileme ${fmtDate(s.next)}` : s.end ? ` · bitti ${fmtDate(s.end)}` : '';
                          })()}
                        </div>
                      ) : null}
                      {row.quote_id && deviceDiff !== 0 ? <div style={{ fontSize: 12, color: 'var(--text-3)' }}>teklif {Number(row.quote_device_count ?? 0).toLocaleString('tr-TR')} ({deviceDiff > 0 ? '+' : ''}{deviceDiff})</div> : null}
                    </td>
                    <td style={tableCell}>
                      <b>{usd(row.amount)}</b>
                      {row.quote_id && amountDiff !== 0 ? <div style={{ fontSize: 12, color: 'var(--text-3)' }}>teklif {usd(row.quote_amount)}</div> : null}
                    </td>
                    <td style={tableCell}>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                        <span style={{ ...pillBase, ...(row.status === 'active' ? pillOk : pillMuted) }}>{row.status === 'active' ? 'Satış' : 'İptal'}</span>
                        {row.sale_type !== 'sale' ? <span style={{ ...pillBase, ...pillRental }}>{row.sale_type === 'mixed' ? 'Satış + Kiralama' : 'Kiralama'}</span> : null}
                      </div>
                      {row.sale_type !== 'sale' ? (
                        <>
                          <div style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 4 }}>aylık kira {usd(row.rental_monthly_amount)}</div>
                          <div style={{ fontSize: 12, color: 'var(--text-2)', marginTop: 2, fontWeight: 700 }}>
                            Operasyon: {rentalOpsLabel(row.rental_ops_status || DEFAULT_RENTAL_OPS_STATUS)}
                          </div>
                          {row.rental_ops_note ? <div style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 2 }}>{row.rental_ops_note}</div> : null}
                        </>
                      ) : null}
                    </td>
                    <td style={{ ...tableCell, whiteSpace: 'nowrap', textAlign: 'right' }}>
                      {canEdit && row.status === 'active' ? (
                        <button type="button" onClick={() => openEdit(row)} style={iconButton} title="Düzenle" aria-label="Düzenle">
                          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></svg>
                        </button>
                      ) : null}
                      {canEdit ? (
                        <button
                          onClick={() => { setCancelling(row); setCancelReason(''); if (row.status === 'cancelled') void 0; }}
                          style={{ ...iconButton, marginLeft: 6, ...(row.status === 'active' ? { color: 'var(--chip-red-color)' } : null) }}
                          title={row.status === 'active' ? 'Satışı iptal et' : 'İptali geri al'}
                          aria-label={row.status === 'active' ? 'Satışı iptal et' : 'İptali geri al'}
                        >
                          {row.status === 'active' ? (
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="m5.6 5.6 12.8 12.8" /></svg>
                          ) : (
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 7v6h6" /><path d="M3 13a9 9 0 1 0 3-6.7" /></svg>
                          )}
                        </button>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {pageInfo.total > pageInfo.pageSize ? (
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', justifyContent: 'flex-end', marginTop: 12, color: 'var(--text-2)', fontSize: 13, fontWeight: 700 }}>
            <span>{pageInfo.total.toLocaleString('tr-TR')} kayıt · Sayfa {page.toLocaleString('tr-TR')} / {pageCount.toLocaleString('tr-TR')}</span>
            <button type="button" style={ghostButton} disabled={loading || page <= 1} onClick={() => goPage(page - 1)}>Önceki</button>
            <button type="button" style={ghostButton} disabled={loading || page >= pageCount} onClick={() => goPage(page + 1)}>Sonraki</button>
          </div>
        ) : null}
      </section>

      {editing ? (
        <div style={modalBackdrop} onClick={() => setEditing(null)}>
          <div style={modalCard} onClick={(e) => e.stopPropagation()}>
            <h2 style={{ margin: 0, fontSize: 20, fontWeight: 900 }}>Satışı Düzenle — {editing.musteri}</h2>
            <p style={{ color: 'var(--text-3)', margin: '6px 0 14px', fontSize: 13 }}>
              {editing.quote_id
                ? <>{editing.quote_no} teklifinden türedi. <b>Teklif belgesi değişmez</b>; burada satış kaydını güncelliyorsun.</>
                : <>Teklifsiz satış kaydı. Yeniden fiyatlanacak teklif satırı yok — tutarı değiştirmek için <b>anlaşma fiyatı</b> gir.</>}
            </p>
            <label style={fieldStyle}>
              <span style={labelStyle}>Cihaz Adedi</span>
              <input type="number" min={0} value={formDevices} onChange={(e) => setFormDevices(e.target.value)} style={inputStyle} />
              <small style={hintStyle}>Boş bırakılan anlaşma fiyatıyla birlikte tutar katalog kademesinden yeniden hesaplanır (teklifteki ürün dağılımı korunur).</small>
            </label>
            <label style={fieldStyle}>
                <span style={labelStyle}>Anlaşma Fiyatı (USD) — toplam tutar, opsiyonel</span>
              <input type="number" min={0} step="0.01" disabled={!canOverridePrice} title={canOverridePrice ? undefined : 'Özel fiyat yetkisi gerekli'} value={formManual} onChange={(e) => setFormManual(e.target.value)} placeholder="Boş = katalogdan hesapla" style={inputStyle} />
              <small style={hintStyle}>Doldurursan katalog hesabı ezilir ve kayıt &quot;anlaşma fiyatı&quot; olarak işaretlenir.</small>
            </label>
            <label style={fieldStyle}>
              <span style={labelStyle}>Satış Tarihi</span>
              <input type="date" value={formDate} onChange={(e) => setFormDate(e.target.value)} style={inputStyle} />
            </label>
            <label style={fieldStyle}>
              <span style={labelStyle}>Satış Kanalı</span>
              <select value={formChannel} onChange={(e) => setFormChannel(e.target.value)} style={inputStyle}>
                <option value="">Seçilmedi</option>
                {channels.map((channel) => <option key={channel.value} value={channel.value}>{channel.label}</option>)}
              </select>
              <small style={hintStyle}>Banka · Direkt Satış · İş Ortağı · Kanal (Forecast&apos;teki liste). Satış / Kiralama ayrımı ayrı bir alandır.</small>
            </label>
            <label style={fieldStyle}>
              <span style={labelStyle}>Satışçı</span>
              <select value={formOwner} onChange={(e) => setFormOwner(e.target.value)} style={inputStyle}>
                {options ? null : <option value={formOwner}>{formOwner || 'Yükleniyor…'}</option>}
                {(options?.owners ?? []).map((owner) => <option key={owner.name} value={owner.name}>{owner.name}</option>)}
                {options && formOwner && !(options.owners ?? []).some((owner) => owner.name === formOwner)
                  ? <option value={formOwner}>{formOwner}</option>
                  : null}
              </select>
              <small style={hintStyle}>Satış kaydının sahibi; ciro ve hedef gerçekleşmesi bu kişiye yazılır. İçe aktarılan geçmiş satışlar Havuz Account&apos;ta durur, buradan doğru satışçıya taşınır.</small>
            </label>
            {editing.sale_type !== 'sale' ? (
              <div style={{ padding: 12, borderRadius: 14, border: '1px solid var(--chip-gold-bd)', background: 'var(--chip-gold-bg)', marginBottom: 12, fontWeight: 800, fontSize: 13, color: 'var(--chip-gold-color)' }}>
                {editing.sale_type === 'mixed' ? 'Satış + Kiralama' : 'Kiralama'} · aylık kira {usd(editing.rental_monthly_amount)}
              </div>
            ) : null}
            {editing.sale_type !== 'sale' ? (
              <>
                <label style={fieldStyle}>
                  <span style={labelStyle}>Kira Başlangıç</span>
                  <input type="date" value={formRentalStart} onChange={(e) => setFormRentalStart(e.target.value)} style={inputStyle} />
                </label>
                <label style={fieldStyle}>
                  <span style={labelStyle}>Kira Bitiş</span>
                  <input type="date" value={formRentalEnd} onChange={(e) => setFormRentalEnd(e.target.value)} style={inputStyle} />
                </label>
                <label style={fieldStyle}>
                  <span style={labelStyle}>Kiralama Operasyon Durumu</span>
                  <select value={formOpsStatus} onChange={(e) => setFormOpsStatus(e.target.value)} style={inputStyle}>
                    {RENTAL_OPS_STATUSES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                  </select>
                  <small style={hintStyle}>Aktif = cihaz sahada, kira işliyor. Retail panelindeki aktif kiralık adet ve aylık gelir bu duruma göre sayılır.</small>
                </label>
                <label style={fieldStyle}>
                  <span style={labelStyle}>Operasyon Notu</span>
                  <input value={formOpsNote} onChange={(e) => setFormOpsNote(e.target.value)} placeholder="Örn. SIM kart eksik · sözleşme imzası bekleniyor" style={inputStyle} />
                  {editing.rental_ops_updated_by ? <small style={hintStyle}>Son güncelleme: {editing.rental_ops_updated_by} · {fmtDate(editing.rental_ops_updated_at ?? null)}</small> : null}
                </label>
              </>
            ) : null}
            <ContractFields value={formContract} onChange={setFormContract} saleDate={formDate} />
            <label style={fieldStyle}>
              <span style={labelStyle}>Not</span>
              <textarea value={formNote} maxLength={1000} onChange={(e) => setFormNote(e.target.value)} rows={3} style={{ ...inputStyle, minHeight: 80, padding: 10 }} />
            </label>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 8 }}>
              <button onClick={() => setEditing(null)} style={ghostButton} disabled={busy}>Vazgeç</button>
              <button onClick={() => void saveEdit()} style={primaryButton} disabled={busy}>{busy ? 'Kaydediliyor…' : 'Kaydet'}</button>
            </div>
          </div>
        </div>
      ) : null}

      {creating ? (
        <div style={modalBackdrop} onClick={() => setCreating(false)}>
          <div style={{ ...modalCard, width: 'min(760px, 100%)' }} onClick={(e) => e.stopPropagation()}>
            <h2 style={{ margin: 0, fontSize: 20, fontWeight: 900 }}>{fromConsignment ? 'Konsinyeyi Satışa Çevir' : 'Satış Ekle (teklifsiz)'}</h2>
            {fromConsignment ? (
              <p style={{ margin: '6px 0 0', fontSize: 13, fontWeight: 700 }}>
                Konsinye: {fromConsignment.label}. Satış kaydedilince bu {fromConsignment.ids.length} cihaz &quot;Satışa Döndü&quot; olur.
              </p>
            ) : null}
            <p style={{ color: 'var(--text-3)', margin: '6px 0 14px', fontSize: 13 }}>
              Teklif oluşturmadan satış kaydı açar. Tutar <b>teklif ekranıyla aynı katalog kademesinden</b> hesaplanır;
              anlaşma fiyatı girersen o ezer. Kayıt ciroya girer.
            </p>

            <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
              <label style={fieldStyle}>
                <span style={labelStyle}>Müşteri *</span>
                <select value={newCustomer} onChange={(e) => setNewCustomer(e.target.value)} style={inputStyle}>
                  <option value="">{options ? 'Seçin' : 'Yükleniyor…'}</option>
                  {(options?.customers ?? []).map((customer) => <option key={customer.id} value={customer.id}>{customer.musteri}</option>)}
                </select>
              </label>
              <label style={fieldStyle}>
                <span style={labelStyle}>Satış Tarihi *</span>
                <input type="date" value={newDate} onChange={(e) => setNewDate(e.target.value)} style={inputStyle} />
              </label>
              <label style={fieldStyle}>
                <span style={labelStyle}>Satış Kanalı</span>
                <select value={newChannel} onChange={(e) => setNewChannel(e.target.value)} style={inputStyle}>
                  <option value="">Seçilmedi</option>
                  {channels.map((channel) => <option key={channel.value} value={channel.value}>{channel.label}</option>)}
                </select>
              </label>
              {canOverridePrice ? <label style={fieldStyle}>
                <span style={labelStyle}>Anlaşma Fiyatı (USD) — toplam tutar, opsiyonel</span>
                <input inputMode="numeric" value={newAgreed} onChange={(e) => setNewAgreed(e.target.value.replace(/[^\d.]/g, ''))} placeholder="Boş = katalogdan hesapla" style={inputStyle} />
              </label> : null}
            </div>

            <div style={{ marginTop: 6 }}>
              <span style={labelStyle}>Ürünler *</span>
              <div style={{ display: 'grid', gap: 8, marginTop: 6 }}>
                {newLines.map((line, index) => (
                  <div key={line.uid} style={{ display: 'grid', gap: 8, gridTemplateColumns: 'minmax(0, 3fr) 92px 132px auto', alignItems: 'center' }}>
                    <select
                      value={line.product_id}
                      onChange={(e) => setNewLines((prev) => prev.map((row) => (row.uid === line.uid ? { ...row, product_id: e.target.value, sale_type: coerceSaleTypeForProduct(options?.products.find((p) => p.id === e.target.value), row.sale_type) } : row)))}
                      style={inputStyle}
                    >
                      <option value="">{options ? 'Ürün seçin' : 'Yükleniyor…'}</option>
                      {(options?.products ?? []).map((product) => (
                        <option key={product.id} value={product.id}>{product.code ? `${product.code} · ` : ''}{product.name}{productUsageSuffix(product)}</option>
                      ))}
                    </select>
                    <input
                      inputMode="numeric"
                      value={line.quantity}
                      onChange={(e) => setNewLines((prev) => prev.map((row) => (row.uid === line.uid ? { ...row, quantity: e.target.value.replace(/\D/g, '') } : row)))}
                      style={inputStyle}
                      aria-label={`Satır ${index + 1} adet`}
                    />
                    <select
                      value={line.sale_type}
                      onChange={(e) => setNewLines((prev) => prev.map((row) => (row.uid === line.uid ? { ...row, sale_type: e.target.value as 'sale' | 'rental' } : row)))}
                      style={inputStyle}
                      aria-label={`Satır ${index + 1} satış tipi`}
                    >
                      <option value="sale" disabled={!productAllowsSaleType(options?.products.find((p) => p.id === line.product_id), 'sale')}>Satış</option>
                      <option value="rental" disabled={!productAllowsSaleType(options?.products.find((p) => p.id === line.product_id), 'rental')}>Kiralama</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => setNewLines((prev) => (prev.length === 1 ? prev : prev.filter((row) => row.uid !== line.uid)))}
                      style={ghostButton}
                      disabled={newLines.length === 1}
                      aria-label="Satırı kaldır"
                    >×</button>
                    {canOverridePrice && line.sale_type === 'sale' ? (
                      <label style={{ ...fieldStyle, gridColumn: '1 / -1' }}>
                        <span style={labelStyle}>Özel Birim Fiyat (USD) — opsiyonel</span>
                        <input
                          type="number" min="0.01" step="0.01" inputMode="decimal"
                          aria-label={`Satır ${index + 1} özel birim fiyat`}
                          value={line.manual_unit_price}
                          onChange={(e) => setNewLines((prev) => prev.map((row) => row.uid === line.uid ? { ...row, manual_unit_price: e.target.value } : row))}
                          placeholder="Boş = katalog baremi"
                          style={inputStyle}
                        />
                        <small style={{ color: 'var(--text-3)' }}>
                          {Number(line.manual_unit_price) > 0 ? `${line.quantity || '0'} × ${line.manual_unit_price} USD = ${(Number(line.quantity) * Number(line.manual_unit_price)).toLocaleString('tr-TR', { maximumFractionDigits: 2 })} USD` : 'Baremden farklı birim fiyat girebilirsiniz.'}
                        </small>
                      </label>
                    ) : null}
                  </div>
                ))}
              </div>
              <button type="button" onClick={() => setNewLines((prev) => [...prev, newLine()])} style={{ ...ghostButton, marginTop: 8 }}>+ Satır ekle</button>
            </div>

            <div style={{ marginTop: 12 }}>
              <ContractFields value={newContract} onChange={setNewContract} saleDate={newDate} />
            </div>

            <label style={{ ...fieldStyle, marginTop: 12 }}>
              <span style={labelStyle}>Not</span>
              <textarea value={newNote} maxLength={1000} onChange={(e) => setNewNote(e.target.value)} rows={2} style={{ ...inputStyle, minHeight: 64, padding: 10 }} />
            </label>

            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 8 }}>
              <button onClick={() => setCreating(false)} style={ghostButton} disabled={busy}>Vazgeç</button>
              <button onClick={() => void submitCreate()} style={primaryButton} disabled={busy || !options}>{busy ? 'Kaydediliyor…' : 'Satışı Kaydet'}</button>
            </div>
          </div>
        </div>
      ) : null}

      {cancelling ? (
        <div style={modalBackdrop} onClick={() => setCancelling(null)}>
          <div style={modalCard} onClick={(e) => e.stopPropagation()}>
            <h2 style={{ margin: 0, fontSize: 20, fontWeight: 900 }}>
              {cancelling.status === 'active' ? 'Satışı İptal Et' : 'İptali Geri Al'} — {cancelling.musteri}
            </h2>
            <p style={{ color: 'var(--text-3)', margin: '6px 0 14px', fontSize: 13 }}>
              {cancelling.status === 'active'
                ? 'İptal edilen satış ciroya girmez; kayıt silinmez, listede "İptal" olarak durur.'
                : 'Satış yeniden aktif olur ve ciroya girer.'}
            </p>
            {cancelling.status === 'active' ? (
              <label style={fieldStyle}>
                <span style={labelStyle}>İptal Nedeni *</span>
                <input value={cancelReason} maxLength={500} onChange={(e) => setCancelReason(e.target.value)} style={inputStyle} placeholder="Örn. müşteri siparişten vazgeçti" />
              </label>
            ) : null}
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 8 }}>
              <button onClick={() => setCancelling(null)} style={ghostButton} disabled={busy}>Vazgeç</button>
              <button
                onClick={() => void submitCancel(cancelling.status !== 'active')}
                style={primaryButton}
                disabled={busy || (cancelling.status === 'active' && !cancelReason.trim())}
              >{busy ? 'İşleniyor…' : cancelling.status === 'active' ? 'İptal Et' : 'Geri Al'}</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

const surface: CSSProperties = { background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 14, padding: 14, boxShadow: 'var(--shadow)' };
const heroStat: CSSProperties = { padding: '9px 12px', borderRadius: 12 };
const primaryButton: CSSProperties = { minHeight: 42, padding: '0 16px', borderRadius: 14, background: '#0e6fc7', color: '#fff', border: 'none', fontWeight: 800, fontFamily: 'inherit', cursor: 'pointer' };
const ghostButton: CSSProperties = { minHeight: 38, padding: '0 14px', borderRadius: 12, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontWeight: 700, fontFamily: 'inherit', cursor: 'pointer' };
const ghostLink: CSSProperties = { display: 'inline-flex', alignItems: 'center', minHeight: 38, padding: '0 14px', borderRadius: 12, background: 'rgba(255,255,255,0.10)', border: '1px solid rgba(255,255,255,0.28)', color: 'white', textDecoration: 'none', fontWeight: 600, fontSize: 13, fontFamily: 'inherit', cursor: 'pointer' };
const heroPrimary: CSSProperties = { display: 'inline-flex', alignItems: 'center', minHeight: 38, padding: '0 16px', borderRadius: 12, background: '#fff', color: '#0b2456', border: 'none', fontWeight: 700, fontSize: 13, fontFamily: 'inherit', cursor: 'pointer', boxShadow: '0 8px 18px rgba(0,0,0,.18)' };
const countBadge: CSSProperties = { fontSize: 12, fontWeight: 700, letterSpacing: 0, padding: '3px 9px', borderRadius: 999, background: 'var(--chip-indigo-bg)', color: 'var(--chip-indigo-color)' };
const iconButton: CSSProperties = { display: 'inline-grid', placeItems: 'center', width: 30, height: 30, padding: 0, borderRadius: 9, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text-2)', cursor: 'pointer', verticalAlign: 'middle' };
const inputStyle: CSSProperties = { minHeight: 42, borderRadius: 14, border: '1px solid var(--border)', padding: '0 12px', background: 'var(--surface)', color: 'var(--text)', fontFamily: 'inherit', fontSize: 14, width: '100%' };
const tableHead: CSSProperties = { textAlign: 'left', padding: '10px 12px', color: 'var(--text-2)', fontWeight: 700, fontSize: 11, letterSpacing: '.07em', textTransform: 'uppercase', background: 'var(--surface-2)', whiteSpace: 'nowrap' };
const tableCell: CSSProperties = { padding: '9px 12px', verticalAlign: 'middle', color: 'var(--text)', fontSize: 13, borderTop: '1px solid var(--border)' };
const pillBase: CSSProperties = { display: 'inline-flex', alignItems: 'center', minHeight: 24, padding: '0 10px', borderRadius: 999, fontWeight: 700, fontSize: 11, whiteSpace: 'nowrap', border: '1px solid transparent' };
const pillOk: CSSProperties = { background: 'var(--chip-green-bg)', color: 'var(--chip-green-color)', borderColor: 'var(--chip-green-bd)' };
const pillMuted: CSSProperties = { background: 'var(--surface-2)', color: 'var(--text-2)', borderColor: 'var(--border)' };
const pillRental: CSSProperties = { background: 'var(--chip-gold-bg)', color: 'var(--chip-gold-color)', borderColor: 'var(--chip-gold-bd)' };
const modalBackdrop: CSSProperties = { position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.55)', display: 'grid', placeItems: 'center', padding: 16, zIndex: 50 };
const modalCard: CSSProperties = { ...surface, width: 'min(560px, 100%)', maxWidth: '100%', maxHeight: '90vh', overflowY: 'auto', display: 'grid', gap: 4 };
/** Sözleşme / faturalama alanları (054) — "+ Satış Ekle" ve Düzenle ortak kullanır. */
function ContractFields({ value, onChange, saleDate }: { value: ContractForm; onChange: (next: ContractForm) => void; saleDate: string }) {
  const start = value.billing || saleDate || '';
  return (
    <div style={{ padding: 12, borderRadius: 14, border: '1px solid var(--border)', background: 'var(--surface-2)', marginBottom: 12 }}>
      <div style={{ ...labelStyle, marginBottom: 8 }}>Sözleşme / Faturalama</div>
      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' }}>
        <label style={{ ...fieldStyle, marginBottom: 0 }}>
          <span style={labelStyle}>Fatura Başlangıç Tarihi</span>
          <input type="date" value={value.billing} onChange={(e) => onChange({ ...value, billing: e.target.value })} style={inputStyle} />
        </label>
        <label style={{ ...fieldStyle, marginBottom: 0 }}>
          <span style={labelStyle}>Sözleşme No</span>
          <input value={value.no} maxLength={80} onChange={(e) => onChange({ ...value, no: e.target.value })} placeholder="Opsiyonel" style={inputStyle} />
        </label>
        <label style={{ ...fieldStyle, marginBottom: 0 }}>
          <span style={labelStyle}>Sözleşme Bitiş Tarihi</span>
          <div style={{ display: 'flex', gap: 6 }}>
            <input type="date" value={value.ended} min={start || undefined} onChange={(e) => onChange({ ...value, ended: e.target.value })} style={{ ...inputStyle, flex: 1, minWidth: 0 }} />
            {value.ended ? (
              <button type="button" onClick={() => onChange({ ...value, ended: '' })} style={{ ...inputStyle, width: 'auto', cursor: 'pointer' }} title="Bitişi kaldır, sözleşme devam etsin">Geri al</button>
            ) : (
              <button type="button" onClick={() => onChange({ ...value, ended: todayIso() })} style={{ ...inputStyle, width: 'auto', cursor: 'pointer', fontWeight: 700 }} title="Bugün itibarıyla sözleşmeyi bitir">Bitir</button>
            )}
          </div>
        </label>
      </div>
      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', marginTop: 12 }}>
        {value.posKind !== 'vuk507' ? (
          <div style={{ display: 'flex', alignItems: 'end' }}>
            <button type="button" onClick={() => onChange({ ...value, posKind: 'vuk507' })} style={{ ...inputStyle, width: 'auto', cursor: 'pointer', fontWeight: 700 }} title="VUK507 cihaz: yıllık GMU ücreti ekle">+ GMU</button>
          </div>
        ) : (
          <label style={{ ...fieldStyle, marginBottom: 0 }}>
            <span style={labelStyle}>VUK507 · GMU Yıllık Ücret (cihaz başı)</span>
            <div style={{ display: 'flex', gap: 6 }}>
              <input inputMode="decimal" value={value.gmuPrice} onChange={(e) => onChange({ ...value, gmuPrice: e.target.value })} placeholder="Örn. 25" style={{ ...inputStyle, flex: 1, minWidth: 0 }} />
              <select value={value.gmuCurrency} onChange={(e) => onChange({ ...value, gmuCurrency: e.target.value })} style={{ ...inputStyle, width: 'auto' }}>
                <option value="USD">USD</option>
                <option value="TRY">TRY</option>
                <option value="EUR">EUR</option>
              </select>
              <button type="button" onClick={() => onChange({ ...value, posKind: '', gmuPrice: '', gmuStart: '' })} style={{ ...inputStyle, width: 'auto', cursor: 'pointer' }} title="GMU'yu kaldır">Kaldır</button>
            </div>
          </label>
        )}
        {value.posKind === 'vuk507' ? (
          <>
            <label style={{ ...fieldStyle, marginBottom: 0 }}>
              <span style={labelStyle}>GMU Fatura Başlangıcı</span>
              <input type="date" value={value.gmuStart} onChange={(e) => onChange({ ...value, gmuStart: e.target.value })} style={inputStyle} />
            </label>
            <label style={{ ...fieldStyle, marginBottom: 0 }}>
              <span style={labelStyle}>GMU Sözleşme Süresi</span>
              <select value={value.gmuYears} onChange={(e) => onChange({ ...value, gmuYears: e.target.value })} style={inputStyle}>
                {[1, 2, 3, 4, 5].map((y) => <option key={y} value={String(y)}>{y} yıl</option>)}
              </select>
            </label>
          </>
        ) : null}
      </div>
      {value.posKind === 'vuk507' ? (() => {
        const s = gmuSchedule({ gmu_start_date: value.gmuStart, billing_start_date: value.billing, sale_date: saleDate, gmu_term_years: Number(value.gmuYears) || null });
        return s.start ? (
          <small style={{ ...hintStyle, display: 'block', marginTop: 8 }}>
            GMU {fmtDate(s.start)} – {fmtDate(s.end)}{s.next ? ` · sıradaki yenileme ${fmtDate(s.next)}` : ''}
            {value.gmuStart ? '' : ' (başlangıç boş: fatura başlangıcı / satış tarihi)'}
          </small>
        ) : null;
      })() : null}
      <small style={{ ...hintStyle, display: 'block', marginTop: 8 }}>
        {value.billing ? '' : 'Fatura başlangıcı boşsa satış tarihi kullanılır. '}
        {value.ended ? `Sözleşme ${fmtDate(value.ended)} tarihinde bitiyor.` : 'Bitiş girilmedikçe sözleşme her ay devam eder.'}
      </small>
    </div>
  );
}

const fieldStyle: CSSProperties = { display: 'grid', gap: 6, marginBottom: 12 };
const labelStyle: CSSProperties = { fontWeight: 800, fontSize: 13, color: 'var(--text-2)' };
const hintStyle: CSSProperties = { color: 'var(--text-3)', fontSize: 12 };
