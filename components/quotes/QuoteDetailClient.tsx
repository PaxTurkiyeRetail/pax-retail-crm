'use client';

import type { CSSProperties } from 'react';
import { safeFetch } from '@/lib/quotes/safe-fetch';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import QuoteGmuFields, { emptyGmu, gmuFromQuote, gmuPayload, type GmuDraft } from '@/components/quotes/QuoteGmuFields';
import { priceLine, rentalMonths, rentalPeriodLabel, sumLineTotals, type SaleType } from '@/lib/quotes/line-pricing';
import { formatDate } from '@/lib/utils';
import { coerceSaleTypeForProduct, productAllowsSaleType, productUsageSuffix } from '@/lib/quotes/catalog';

type QuoteDetail = {
  id: string;
  quote_no: string;
  proposal_date: string;
  valid_until: string;
  follow_up_date: string;
  status: 'draft' | 'sent' | 'closed';
  closed_reason: string | null;
  probability: number;
  opportunity_title: string | null;
  owner_name: string | null;
  total_amount: number;
  total_device_count: number;
  monthly_amount: number;
  hardware_amount: number;
  formatted_total_amount: string;
  formatted_hardware_amount: string;
  formatted_monthly_amount: string;
  note: string | null;
  customer: { id: string; musteri: string; sektor: string | null; sorumlu: string | null; entegrasyon_tipi: string | null } | null;
  items: Array<{
    id: string;
    product_id?: string | null;
    product_name_snapshot: string;
    product_code_snapshot: string;
    product_type: string;
    category: string;
    quantity: number;
    unit_price: number;
    total_price: number;
    formatted_total_price: string;
    formatted_unit_price: string;
    billing_period: string;
    is_recurring: boolean;
    /** Kiralama satırı (08.09): tarihli, aylık kira bedeli elle. */
    sale_type?: 'sale' | 'rental' | null;
    rental_start_date?: string | null;
    rental_end_date?: string | null;
    rental_monthly_price?: number | null;
    /** 'manual' = özel birim fiyat (13.10.2026). */
    price_source?: 'catalog' | 'manual' | null;
    catalog_unit_price?: number | null;
  }>;
};

type Product = {
  id: string;
  code: string;
  name: string;
  category: string;
  product_type: 'device' | 'bundle' | 'recurring' | 'peripheral';
  is_recurring: boolean;
  billing_period: 'one_time' | 'monthly';
  description: string;
  /** Katalog kira tarifesi (USD/ay); null = kiralanamaz. */
  rental_monthly_price?: number | null; usage_type?: string;
};

type Rule = { product_id: string; min_qty: number; max_qty: number | null; unit_price: number };
type EditItem = {
  uid: string; product_id: string; quantity: number;
  /** Kiralama: aylık kira katalog tarifesinden; tarih ve kira girişi yok — sadece adet (08.09). */
  sale_type: SaleType;
  /** Özel birim fiyat; boş = katalog. */
  manual_unit_price: string;
};
const emptyEditLine = (): EditItem => ({ uid: randomId(), product_id: '', quantity: 1, sale_type: 'sale', manual_unit_price: '' });

function randomId() {
  return Math.random().toString(36).slice(2, 10);
}

function money(value: number) {
  return new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(value || 0);
}

function resolveProductId(item: QuoteDetail['items'][number], products: Product[]) {
  const explicit = String(item.product_id ?? '').trim();
  if (explicit) return explicit;

  const byCode = products.find((product) => product.code === item.product_code_snapshot);
  if (byCode) return byCode.id;

  const byName = products.find((product) => product.name === item.product_name_snapshot);
  return byName?.id ?? '';
}

export default function QuoteDetailClient({ quoteId }: { quoteId: string }) {
  const [quote, setQuote] = useState<QuoteDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<string | null>(null);
  // Kapatma penceresi (07.09): Türkçe, iki net yol — Satışa Dönüştür / Kaybedildi.
  const [closeMode, setCloseMode] = useState<null | 'won' | 'lost'>(null);
  const [closedReasonKind, setClosedReasonKind] = useState<'lost' | 'expired' | 'no_interest'>('lost');
  const [lossReasonKey, setLossReasonKey] = useState('');
  const [lossReasons, setLossReasons] = useState<Array<{ key: string; label: string }>>([]);
  const [closeNote, setCloseNote] = useState('');
  const [movePhase, setMovePhase] = useState(true);
  const [salesChannels, setSalesChannels] = useState<Array<{ value: string; label: string }>>([]);
  const [wonContract, setWonContract] = useState({ sales_channel: '', agreed_amount: '', sale_date: '', billing_start_date: '', contract_no: '', contract_months: '', gmu_start_date: '' });
  const [saleInfo, setSaleInfo] = useState<{ saleId: string | null; phaseMoved: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [editMode, setEditMode] = useState(false);
  // Listeden "Düzenle" ile gelindiyse (?edit=1) düzenleme formu açık başlar.
  const quoteLoadedId = quote?.id;
  const quoteClosed = quote?.status === 'closed';
  useEffect(() => {
    if (!quoteLoadedId || quoteClosed) return;
    if (new URLSearchParams(window.location.search).get('edit') === '1') setEditMode(true);
  }, [quoteLoadedId, quoteClosed]);
  const [products, setProducts] = useState<Product[]>([]);
  const [rules, setRules] = useState<Rule[]>([]);
  const [probabilities, setProbabilities] = useState<number[]>([10, 30, 60, 90]);
  const [canOverridePrice, setCanOverridePrice] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editProbability, setEditProbability] = useState(60);
  const [editNote, setEditNote] = useState('');
  const [editGmu, setEditGmu] = useState<GmuDraft>(emptyGmu());
  const [editItems, setEditItems] = useState<EditItem[]>([]);
  const router = useRouter();

  const load = async () => {
    setLoading(true);
    setMsg(null);
    const res = await fetch(`/api/quotes/detail?quoteId=${quoteId}`, {
      cache: 'no-store',
      headers: { 'cache-control': 'no-store' },
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) setMsg(json?.message || 'Teklif bulunamadı.');
    else setQuote(json.quote ?? null);
    setLoading(false);
  };

  const loadOptions = async () => {
    const res = await fetch('/api/quotes/options', { cache: 'no-store' });
    const json = await res.json().catch(() => ({}));
    if (res.ok) {
      setProducts(json.products ?? []);
      setRules(json.rules ?? []);
      setProbabilities(json.probabilities ?? [10, 30, 60, 90]);
      setCanOverridePrice(Boolean(json.canOverridePrice));
      setLossReasons((json.lossReasons ?? []) as Array<{ key: string; label: string }>);
      setSalesChannels((json.salesChannels ?? []) as Array<{ value: string; label: string }>);
    }
  };

  useEffect(() => { void load(); }, [quoteId]);
  useEffect(() => { void loadOptions(); }, []);

  useEffect(() => {
    if (!quote) return;
    setEditTitle(quote.opportunity_title ?? '');
    setEditProbability(Number(quote.probability ?? 60));
    setEditNote(quote.note ?? '');
    setEditGmu(gmuFromQuote(quote as any));
    setEditItems(
      (quote.items ?? []).map((item) => ({
        uid: item.id || randomId(),
        product_id: resolveProductId(item, products),
        quantity: Number(item.quantity ?? 1) || 1,
        sale_type: item.sale_type === 'rental' ? 'rental' as SaleType : 'sale' as SaleType,
        manual_unit_price: item.price_source === 'manual' && item.unit_price != null ? String(Number(item.unit_price)) : '',
      }))
    );
  }, [quote, products]);

  const health = useMemo(() => {
    if (!quote) return 'on_track';
    const today = new Date().toISOString().slice(0, 10);
    if (quote.follow_up_date && quote.follow_up_date < today && quote.status !== 'closed') return 'overdue';
    if (quote.valid_until && quote.valid_until < today && quote.status === 'sent') return 'expired';
    return 'on_track';
  }, [quote]);

  const productMap = useMemo(() => new Map(products.map((product) => [product.id, product])), [products]);
  const rulesByProduct = useMemo(() => {
    const map = new Map<string, Rule[]>();
    rules.forEach((rule) => {
      const list = map.get(rule.product_id) ?? [];
      list.push(rule);
      map.set(rule.product_id, list);
    });
    return map;
  }, [rules]);

  // Fiyatlama sunucuyla aynı modülden (lib/quotes/line-pricing.ts).
  const resolvedEditItems = useMemo(() => editItems.map((item) => {
    const product = productMap.get(item.product_id) ?? null;
    const priced = priceLine({
      product_id: item.product_id, quantity: item.quantity, sale_type: item.sale_type,
      manual_unit_price: item.manual_unit_price.trim() ? Number(item.manual_unit_price) : null,
    }, rulesByProduct.get(item.product_id) ?? [], product);
    return { ...item, product, priced, rule: priced.rule, rule_label: priced.rule_label, unit_price: priced.unit_price, total_price: priced.total_price };
  }), [editItems, productMap, rulesByProduct]);

  const editTotals = useMemo(() => {
    const t = sumLineTotals(resolvedEditItems.map((item) => ({ quantity: item.quantity, product: item.product, priced: item.priced })));
    return { totalDevices: t.totalDevices, totalAmount: t.totalAmount, monthlyAmount: t.monthlyAmount, rentalAmount: t.rentalAmount };
  }, [resolvedEditItems]);

  const patchEditLine = (uid: string, patch: Partial<EditItem>) => setEditItems((current) => current.map((row) => row.uid === uid ? { ...row, ...patch } : row));
  const toggleEditSaleType = (uid: string, next: SaleType) => setEditItems((current) => current.map((row) => (row.uid === uid ? { ...row, sale_type: next } : row)));

  const editValid = Boolean(editTitle.trim() && resolvedEditItems.length && resolvedEditItems.every((item) => item.product_id && item.quantity > 0 && item.priced.priced));

  async function updateStatus(status: 'sent' | 'closed', options?: { closedReason?: string; lossReasonKey?: string; note?: string; movePhase?: boolean }) {
    setBusy(true);
    setMsg(null);
    const res = await safeFetch('/api/quotes/status', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
      body: JSON.stringify({
        quote_id: quoteId,
        status,
        closed_reason: status === 'closed' ? (options?.closedReason ?? 'won') : null,
        loss_reason_key: options?.lossReasonKey ?? null,
        close_note: options?.note ?? null,
        move_to_order_phase: options?.movePhase ?? false,
        contract: options?.closedReason === 'won' ? wonContract : undefined,
      }),
    });
    const json = await res.json().catch(() => ({}));

    if (!res.ok) {
      setMsg(json?.message || 'Durum güncellenemedi.');
      setBusy(false);
      return;
    }

    if (status === 'closed' && (options?.closedReason ?? 'won') === 'won') {
      setSaleInfo({ saleId: json?.sale_id ?? null, phaseMoved: Boolean(json?.phase_moved) });
    }
    setCloseMode(null);
    setCloseNote('');
    await load();
    setMsg('Teklif durumu güncellendi.');
    router.refresh();
    setBusy(false);
  }

  async function saveEdit() {
    if (!editValid || busy) return;
    setBusy(true);
    setMsg(null);

    const res = await safeFetch('/api/quotes/update', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
      body: JSON.stringify({
        quote_id: quoteId,
        opportunity_title: editTitle,
        probability: editProbability,
        ...gmuPayload(editGmu),
        note: editNote,
        items: editItems.map((item) => ({
          product_id: item.product_id, quantity: Number(item.quantity), sale_type: item.sale_type,
          rental_monthly_price: null,
          manual_unit_price: item.sale_type === 'sale' && item.manual_unit_price.trim() ? Number(item.manual_unit_price) : null,
        })),
      }),
    });
    const json = await res.json().catch(() => ({}));

    if (!res.ok) {
      setMsg(json?.message || 'Teklif güncellenemedi.');
      setBusy(false);
      return;
    }

    setEditMode(false);
    await load();
    setMsg('Teklif kaydedildi.');
    router.refresh();
    setBusy(false);
  }

  if (loading) return <div style={surface}>Yükleniyor...</div>;
  if (!quote) return <div style={surface}>{msg || 'Kayıt bulunamadı.'}</div>;

  return (
    <main style={{ display: 'grid', gap: 18 }}>
      <div className="pax-hero">
        <span className="pax-hero-eyebrow">Teklif Detayı</span>
        <h1 className="pax-hero-title">{quote.quote_no}</h1>
        <p className="pax-hero-description">{quote.opportunity_title || 'Teklif kaydı'} · {quote.customer?.musteri || '-'}</p>
        <div style={{ position: 'relative', zIndex: 1, display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
          <span style={heroPill}>{quoteStatusLabel(quote.status, quote.closed_reason)}</span>
          <span style={heroPill}>{quote.items?.length ?? 0} kalem</span>
          {health === 'overdue' ? <span style={{ ...heroPill, background: 'rgba(239,68,68,0.28)', border: '1px solid rgba(252,165,165,0.55)' }}>Takip gecikti</span> : null}
        </div>
        <div style={{ position: 'relative', zIndex: 1, display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 14 }}>
          {/* Düz <a>: Link, API adresini ön yükleyip her açılışta PDF ürettiriyordu. */}
          <a href={`/api/quotes/${quote.id}/pdf`} target="_blank" rel="noopener" style={{ ...ghostLink, background: 'rgba(255,255,255,0.12)', border: '1px solid rgba(255,255,255,0.2)', color: 'white' }}>PAX Teklif İndir</a>
          <button disabled={busy || quote.status === 'closed'} onClick={() => setEditMode((value) => !value)} style={{ ...ghostButton, background: 'rgba(255,255,255,0.12)', border: '1px solid rgba(255,255,255,0.2)', color: 'white' }}>{editMode ? 'Düzenlemeyi Kapat' : 'Düzenle'}</button>
          {quote.status === 'draft' ? <button disabled={busy} onClick={() => void updateStatus('sent')} title="Teklif gönderildi sayılır, takip aktivitesi de açılır" style={{ ...primaryButton, background: 'white', color: '#1e3a8a', border: 'none' }}>{busy ? 'İşleniyor...' : 'Gönderildi olarak işaretle'}</button> : null}
          {quote.status !== 'closed' ? (
            <>
              <button
                disabled={busy}
                onClick={() => { setCloseMode('won'); setCloseNote(''); setMovePhase(true); }}
                style={{ ...primaryButton, background: '#059669', color: 'white', border: 'none' }}
              >✓ Satışa Dönüştür</button>
              <button
                disabled={busy}
                onClick={() => { setCloseMode('lost'); setCloseNote(''); setClosedReasonKind('lost'); setLossReasonKey(''); }}
                style={{ ...ghostButton, background: 'rgba(255,255,255,0.12)', border: '1px solid rgba(255,255,255,0.2)', color: 'white' }}
              >Kaybedildi / Kapat</button>
            </>
          ) : null}
        </div>
      </div>

      {msg ? <div style={{ ...surface, color: 'var(--chip-red-color)' }}>{msg}</div> : null}

      {saleInfo ? (
        <div style={{ ...surface, borderColor: 'var(--chip-green-bd)', background: 'var(--chip-green-bg)', color: 'var(--chip-green-color)', fontWeight: 700 }}>
          Teklif satışa dönüştürüldü.{saleInfo.phaseMoved ? ' Müşteri Sipariş fazına taşındı.' : ''}{' '}
          <Link href="/crm/sales" style={{ color: 'inherit', textDecoration: 'underline' }}>Satışlar ekranından</Link> cihaz adedini ve tutarı güncelleyebilirsin; teklif belgesi değişmez.
        </div>
      ) : null}

      {closeMode === 'won' ? (
        <div style={modalBackdrop} onClick={() => setCloseMode(null)}>
          <div style={modalCard} onClick={(e) => e.stopPropagation()}>
            <h2 style={{ margin: 0, fontSize: 20, fontWeight: 900 }}>Satışa Dönüştür</h2>
            <p style={{ color: 'var(--text-3)', margin: '6px 0 12px', fontSize: 13 }}>
              {quote.quote_no} · {quote.customer?.musteri || '-'} · {quote.total_device_count ?? 0} cihaz ·{' '}
              ${Number(quote.total_amount ?? 0).toLocaleString('tr-TR', { maximumFractionDigits: 0 })}
              <br />
              Teklif kazanıldı olarak kapanır ve <b>Satışlar</b> ekranında düzenlenebilir bir satış kaydı açılır.
              Ciro raporları bu satıştan beslenir; teklif belgesi olduğu gibi kalır.
            </p>
            <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginBottom: 12 }}>
              <input type="checkbox" checked={movePhase} onChange={(e) => setMovePhase(e.target.checked)} style={{ marginTop: 3 }} />
              <span style={{ fontWeight: 700, fontSize: 13, color: 'var(--text-2)' }}>
                Müşteriyi <b>Sipariş</b> fazına taşı (faz 15)
                <small style={{ display: 'block', color: 'var(--text-3)', fontWeight: 600 }}>
                  Aktivite kaydı olarak yazılır; müşteri daha ileri bir fazdaysa dokunulmaz.
                </small>
              </span>
            </label>
            <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', marginBottom: 12 }}>
              <label style={{ display: 'grid', gap: 6 }}>
                <span style={{ fontWeight: 800, fontSize: 13, color: 'var(--text-2)' }}>Satış kanalı</span>
                <select value={wonContract.sales_channel} onChange={(e) => setWonContract({ ...wonContract, sales_channel: e.target.value })} style={inputStyle}>
                  <option value="">Seç…</option>
                  {salesChannels.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                </select>
              </label>
              <label style={{ display: 'grid', gap: 6 }}>
                <span style={{ fontWeight: 800, fontSize: 13, color: 'var(--text-2)' }}>Anlaşılan tutar (USD)</span>
                <input inputMode="decimal" value={wonContract.agreed_amount} onChange={(e) => setWonContract({ ...wonContract, agreed_amount: e.target.value })} style={inputStyle} placeholder={Number(quote.total_amount ?? 0).toLocaleString('tr-TR')} />
                <small style={{ color: 'var(--text-3)' }}>Boşsa teklif toplamı.</small>
              </label>
              <label style={{ display: 'grid', gap: 6 }}>
                <span style={{ fontWeight: 800, fontSize: 13, color: 'var(--text-2)' }}>Satış tarihi</span>
                <input type="date" value={wonContract.sale_date} onChange={(e) => setWonContract({ ...wonContract, sale_date: e.target.value })} style={inputStyle} />
                <small style={{ color: 'var(--text-3)' }}>Boşsa bugün.</small>
              </label>
              <label style={{ display: 'grid', gap: 6 }}>
                <span style={{ fontWeight: 800, fontSize: 13, color: 'var(--text-2)' }}>Fatura başlangıcı</span>
                <input type="date" value={wonContract.billing_start_date} onChange={(e) => setWonContract({ ...wonContract, billing_start_date: e.target.value })} style={inputStyle} />
              </label>
              <label style={{ display: 'grid', gap: 6 }}>
                <span style={{ fontWeight: 800, fontSize: 13, color: 'var(--text-2)' }}>Sözleşme no</span>
                <input value={wonContract.contract_no} maxLength={80} onChange={(e) => setWonContract({ ...wonContract, contract_no: e.target.value })} style={inputStyle} />
              </label>
              <label style={{ display: 'grid', gap: 6 }}>
                <span style={{ fontWeight: 800, fontSize: 13, color: 'var(--text-2)' }}>Sözleşme süresi (ay)</span>
                <input inputMode="numeric" value={wonContract.contract_months} onChange={(e) => setWonContract({ ...wonContract, contract_months: e.target.value.replace(/\D/g, '') })} style={inputStyle} placeholder="Örn. 12" />
              </label>
              {(quote as any).gmu_unit_price != null ? (
                <label style={{ display: 'grid', gap: 6 }}>
                  <span style={{ fontWeight: 800, fontSize: 13, color: 'var(--text-2)' }}>GMU fatura başlangıcı</span>
                  <input type="date" value={wonContract.gmu_start_date} onChange={(e) => setWonContract({ ...wonContract, gmu_start_date: e.target.value })} style={inputStyle} />
                  <small style={{ color: 'var(--text-3)' }}>Boşsa fatura başlangıcı kullanılır.</small>
                </label>
              ) : null}
            </div>
            {!wonContract.billing_start_date ? (
              <div style={{ fontSize: 12, color: '#b45309', marginBottom: 12 }}>Fatura başlangıcı boş bırakılırsa satışta sonradan girilmeli; faturalama ve GMU yenileme raporu buna bağlı.</div>
            ) : null}
            <label style={{ display: 'grid', gap: 6, marginBottom: 12 }}>
              <span style={{ fontWeight: 800, fontSize: 13, color: 'var(--text-2)' }}>Not (opsiyonel)</span>
              <textarea value={closeNote} maxLength={1000} onChange={(e) => setCloseNote(e.target.value)} rows={3} style={{ ...inputStyle, minHeight: 76, padding: 10 }} placeholder="Sipariş / sözleşme bilgisi, teslim planı…" />
            </label>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
              <button onClick={() => setCloseMode(null)} style={ghostButton} disabled={busy}>Vazgeç</button>
              <button
                onClick={() => void updateStatus('closed', { closedReason: 'won', note: closeNote, movePhase })}
                style={{ ...primaryButton, background: '#059669', color: 'white', border: 'none' }}
                disabled={busy}
              >{busy ? 'İşleniyor…' : 'Satışa Dönüştür'}</button>
            </div>
          </div>
        </div>
      ) : null}

      {closeMode === 'lost' ? (
        <div style={modalBackdrop} onClick={() => setCloseMode(null)}>
          <div style={modalCard} onClick={(e) => e.stopPropagation()}>
            <h2 style={{ margin: 0, fontSize: 20, fontWeight: 900 }}>Teklifi Kapat</h2>
            <p style={{ color: 'var(--text-3)', margin: '6px 0 12px', fontSize: 13 }}>
              {quote.quote_no} · {quote.customer?.musteri || '-'} — kayıp nedeni ve kısa açıklama zorunlu; kayıp analizi bu kırılımdan çıkıyor.
            </p>
            <label style={{ display: 'grid', gap: 6, marginBottom: 12 }}>
              <span style={{ fontWeight: 800, fontSize: 13, color: 'var(--text-2)' }}>Kapanış Türü *</span>
              <select value={closedReasonKind} onChange={(e) => setClosedReasonKind(e.target.value as 'lost' | 'expired' | 'no_interest')} style={inputStyle}>
                <option value="lost">Kaybedildi</option>
                <option value="expired">Süresi doldu</option>
                <option value="no_interest">İlgilenmiyor</option>
              </select>
            </label>
            <label style={{ display: 'grid', gap: 6, marginBottom: 12 }}>
              <span style={{ fontWeight: 800, fontSize: 13, color: 'var(--text-2)' }}>Kayıp Nedeni *</span>
              <select value={lossReasonKey} onChange={(e) => setLossReasonKey(e.target.value)} style={inputStyle}>
                <option value="">Seçiniz…</option>
                {lossReasons.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
              </select>
            </label>
            <label style={{ display: 'grid', gap: 6, marginBottom: 12 }}>
              <span style={{ fontWeight: 800, fontSize: 13, color: 'var(--text-2)' }}>Açıklama *</span>
              <textarea value={closeNote} maxLength={1000} onChange={(e) => setCloseNote(e.target.value)} rows={3} style={{ ...inputStyle, minHeight: 76, padding: 10 }} placeholder="Ne oldu? (rakip fiyatı, bütçe kalmadı, karar ertelendi…)" />
            </label>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
              <button onClick={() => setCloseMode(null)} style={ghostButton} disabled={busy}>Vazgeç</button>
              <button
                onClick={() => void updateStatus('closed', { closedReason: closedReasonKind, lossReasonKey, note: closeNote })}
                style={primaryButton}
                disabled={busy || !lossReasonKey || !closeNote.trim()}
              >{busy ? 'İşleniyor…' : 'Teklifi Kapat'}</button>
            </div>
          </div>
        </div>
      ) : null}

      {editMode ? (
        <section style={surface}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center', marginBottom: 16 }}>
            <div>
              <div style={{ fontWeight: 900, fontSize: 20 }}>Teklifi Düzenle</div>
              <div style={{ color: 'var(--text-3)', marginTop: 4 }}>Ürün, adet, olasılık ve notları burada güncelleyebilirsin.</div>
            </div>
            <button disabled={!editValid || busy} onClick={() => void saveEdit()} style={primaryButton}>{busy ? 'Kaydediliyor...' : 'Değişiklikleri Kaydet'}</button>
          </div>

          <div style={{ display: 'grid', gap: 14 }}>
            <div className="quote-detail-head-grid" style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 12 }}>
              <div>
                <label style={labelStyle}>Senaryo Başlığı</label>
                <input value={editTitle} maxLength={200} onChange={(event) => setEditTitle(event.target.value)} style={{ ...inputStyle, width: '100%' }} />
              </div>
              <div>
                <label style={labelStyle}>Olasılık</label>
                <select value={editProbability} onChange={(event) => setEditProbability(Number(event.target.value))} style={{ ...inputStyle, width: '100%' }}>
                  {probabilities.map((value) => <option key={value} value={value}>%{value}</option>)}
                </select>
              </div>
            </div>

            <div>
              <label style={labelStyle}>İç Not</label>
              <input value={editNote} maxLength={2000} onChange={(event) => setEditNote(event.target.value)} style={{ ...inputStyle, width: '100%' }} />
            </div>

            <QuoteGmuFields value={editGmu} onChange={setEditGmu} devices={Number(quote.total_device_count ?? 0)} />

            <div style={{ display: 'grid', gap: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong>Teklif Satırları</strong>
                <button type="button" onClick={() => setEditItems((current) => [...current, emptyEditLine()])} style={ghostButton}>+ Satır Ekle</button>
              </div>

              {resolvedEditItems.map((item, index) => (
                <div key={item.uid} className="quote-detail-line-grid" style={{ display: 'grid', gridTemplateColumns: '2fr 130px 110px 130px auto', gap: 10, alignItems: 'end', border: '1px solid var(--border)', borderRadius: 16, padding: 12 }}>
                  <div>
                    <label style={labelStyle}>Ürün</label>
                    <select value={item.product_id} onChange={(event) => setEditItems((current) => current.map((row) => row.uid === item.uid ? { ...row, product_id: event.target.value, sale_type: coerceSaleTypeForProduct(productMap.get(event.target.value), row.sale_type) } : row))} style={{ ...inputStyle, width: '100%' }}>
                      <option value="">Ürün seç...</option>
                      {products.map((product) => <option key={product.id} value={product.id}>{product.name}{productUsageSuffix(product)}</option>)}
                    </select>
                    {item.product ? <div style={{ marginTop: 5, color: 'var(--text-3)', fontSize: 12 }}>{item.product.category} · {item.product.description}</div> : null}
                  </div>
                  <div>
                    <label style={labelStyle}>Adet</label>
                    <input type="number" min={1} value={item.quantity} onChange={(event) => patchEditLine(item.uid, { quantity: Math.max(1, Number(event.target.value || 1)) })} style={{ ...inputStyle, width: '100%' }} />
                  </div>
                  <div>
                    <label style={labelStyle}>{item.sale_type === 'rental' ? 'Kira' : 'Barem'}</label>
                    <div style={readonlyBox}>{item.sale_type === 'rental' ? `${money(item.unit_price)} / ay` : item.priced.price_source === 'manual' ? 'Özel fiyat' : item.rule_label}</div>
                  </div>
                  <div>
                    <label style={labelStyle}>{item.sale_type === 'rental' ? 'Aylık' : 'Toplam'}</label>
                    <div style={readonlyBox}>{money(item.total_price)}{item.sale_type === 'rental' || item.product?.is_recurring ? ' / ay' : ''}</div>
                  </div>
                  <button type="button" disabled={editItems.length <= 1} onClick={() => setEditItems((current) => current.filter((row) => row.uid !== item.uid))} style={{ ...ghostButton, color: '#991b1b' }}>Sil</button>
                  <div style={{ gridColumn: '1 / -1', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                    <div style={{ color: 'var(--text-3)', fontSize: 12 }}>Satır {index + 1} · {item.sale_type === 'rental' ? `Aylık kira: ${money(item.unit_price)} × ${item.quantity} = ${money(item.priced.monthly_total)} / ay` : `Birim fiyat: ${money(item.unit_price)}`}{item.priced.problem ? <span style={{ color: '#b91c1c', fontWeight: 700 }}> · {item.priced.problem}</span> : null}</div>
                    <div role="radiogroup" aria-label="Satış tipi" style={{ display: 'inline-flex', padding: 3, borderRadius: 12, border: '1px solid var(--border)', background: 'var(--surface)' }}>
                      {(['sale', 'rental'] as SaleType[]).map((kind) => (
                        <button key={kind} type="button" role="radio" aria-checked={item.sale_type === kind} onClick={() => toggleEditSaleType(item.uid, kind)} disabled={!productAllowsSaleType(item.product, kind)}
                          style={{ minHeight: 28, padding: '0 12px', borderRadius: 9, border: 'none', cursor: 'pointer', fontSize: 12, fontWeight: 800, fontFamily: 'inherit', background: item.sale_type === kind ? (kind === 'rental' ? '#b45309' : '#4338ca') : 'transparent', color: item.sale_type === kind ? '#fff' : 'var(--text-2)', opacity: productAllowsSaleType(item.product, kind) ? 1 : 0.5 }}>
                          {kind === 'sale' ? 'Satış' : 'Kiralama'}
                        </button>
                      ))}
                    </div>
                  </div>
                  {item.sale_type === 'sale' && item.product && !item.product.is_recurring && (canOverridePrice || item.manual_unit_price.trim()) ? (
                    <div style={{ gridColumn: '1 / -1', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                      <label style={labelStyle}>Özel birim fiyat (USD)</label>
                      <input type="number" min={0} step="0.01" disabled={!canOverridePrice} value={item.manual_unit_price} onChange={(event) => patchEditLine(item.uid, { manual_unit_price: event.target.value })} placeholder={item.priced.catalog_unit_price != null ? `Katalog: ${item.priced.catalog_unit_price}` : 'Katalogda kademe yok'} style={{ ...inputStyle, width: 180 }} />
                      {item.priced.price_source === 'manual' && item.priced.catalog_unit_price != null ? <span style={{ color: 'var(--text-3)', fontSize: 12 }}>Katalog {money(item.priced.catalog_unit_price)} · fark {money(item.unit_price - item.priced.catalog_unit_price)} / adet</span> : null}
                    </div>
                  ) : null}
                  {item.sale_type === 'rental' && item.product && !item.product.rental_monthly_price ? (
                    <div style={{ gridColumn: '1 / -1', padding: 10, borderRadius: 12, border: '1px solid var(--chip-red-bd)', background: 'var(--chip-red-bg)', color: 'var(--chip-red-color)', fontSize: 12, fontWeight: 800 }}>
                      Bu ürünün kiralama tarifesi yok (Ürün &amp; Fiyat Yönetimi → Aylık kira).
                    </div>
                  ) : null}
                </div>
              ))}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))', gap: 12 }}>
              <KpiCard label="Toplam cihaz" value={String(editTotals.totalDevices)} />
              <KpiCard label="Teklif tutarı" value={money(editTotals.totalAmount)} />
              {editTotals.rentalAmount > 0 ? <KpiCard label="Kiralama sözleşme değeri" value={money(editTotals.rentalAmount)} /> : null}
              <KpiCard label="Aylık hizmet + kira" value={`${money(editTotals.monthlyAmount)} / ay`} />
            </div>
          </div>
        </section>
      ) : null}

      <section style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))' }}>
        <div style={{ ...surfaceCard, boxShadow: 'inset 3px 0 0 #4f46e5, var(--shadow)' }}><div style={miniTitle}>Toplam Tutar</div><div style={bigValue}>{quote.formatted_total_amount}</div><div style={kpiHint}>Donanım {quote.formatted_hardware_amount} · Aylık {quote.formatted_monthly_amount}</div></div>
        {(quote as any).gmu_unit_price != null ? (
          <div style={{ ...surfaceCard, boxShadow: 'inset 3px 0 0 #f59e0b, var(--shadow)' }}><div style={miniTitle}>GMU (VUK507)</div><div style={bigValue}>{(Number((quote as any).gmu_unit_price) * Number(quote.total_device_count ?? 0)).toLocaleString('tr-TR')} {(quote as any).gmu_currency}/yıl</div><div style={kpiHint}>Cihaz başı {Number((quote as any).gmu_unit_price).toLocaleString('tr-TR')} {(quote as any).gmu_currency} · {(quote as any).gmu_term_years ?? 1} yıl</div></div>
        ) : null}
        <div style={{ ...surfaceCard, boxShadow: 'inset 3px 0 0 #0ea5e9, var(--shadow)' }}><div style={miniTitle}>Toplam Cihaz</div><div style={bigValue}>{quote.total_device_count}</div><div style={kpiHint}>Aylık hizmet kalemleri hariç</div></div>
        <div style={{ ...surfaceCard, boxShadow: 'inset 3px 0 0 #10b981, var(--shadow)' }}>
          <div style={miniTitle}>Kazanma Olasılığı</div>
          <div style={bigValue}>%{quote.probability}</div>
          <div style={{ marginTop: 8, height: 6, borderRadius: 999, background: 'var(--surface-2)', overflow: 'hidden' }}>
            <div style={{ width: `${Math.max(0, Math.min(100, Number(quote.probability ?? 0)))}%`, height: '100%', borderRadius: 999, background: Number(quote.probability ?? 0) >= 70 ? '#10b981' : Number(quote.probability ?? 0) >= 40 ? '#f59e0b' : '#94a3b8' }} />
          </div>
        </div>
        <div style={{ ...surfaceCard, boxShadow: `inset 3px 0 0 ${health === 'overdue' ? '#ef4444' : '#f59e0b'}, var(--shadow)` }}><div style={miniTitle}>Takip Tarihi</div><div style={bigValue}>{formatDate(quote.follow_up_date)}</div><div style={{ ...kpiHint, color: health === 'overdue' ? 'var(--chip-red-color)' : 'var(--text-3)', fontWeight: health === 'overdue' ? 700 : 500 }}>{health === 'overdue' ? 'Takip gecikti' : 'Süresi içinde'}</div></div>
      </section>

      <section className="quote-detail-meta-grid" style={{ display: 'grid', gap: 12, gridTemplateColumns: 'minmax(0,0.8fr) minmax(0,1.7fr)', alignItems: 'start' }}>
        <div style={surface}>
          <div style={sectionTitle}>Müşteri ve teklif bilgileri</div>
          <div style={{ display: 'grid', gap: 8, marginTop: 12 }}>
            <MetaRow label="Müşteri" value={quote.customer?.musteri || '—'} />
            <MetaRow label="Sektör" value={quote.customer?.sektor || '—'} />
            <MetaRow label="Sorumlu" value={quote.customer?.sorumlu || '—'} />
            <MetaRow label="Entegrasyon" value={quote.customer?.entegrasyon_tipi || '—'} />
            <MetaRow label="Teklif tarihi" value={formatDate(quote.proposal_date)} />
            <MetaRow label="Geçerlilik" value={formatDate(quote.valid_until)} />
            <MetaRow label="Satışçı" value={quote.owner_name || '—'} />
            <MetaRow label="İç not" value={quote.note || '—'} />
          </div>
        </div>
        <div style={surface}>
          <div style={{ ...sectionTitle, display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>Teklif kalemleri <span style={countBadge}>{quote.items.length}</span></div>
          <div style={{ overflowX: 'auto', border: '1px solid var(--border)', borderRadius: 12 }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 640 }}>
            <thead><tr>{['Ürün', 'Satış Tipi', 'Kategori', 'Adet', 'Birim', 'Toplam'].map((head, index) => <th key={head} style={{ ...tableHead, textAlign: index >= 3 ? 'right' : 'left' }}>{head}</th>)}</tr></thead>
            <tbody>
              {quote.items.map((item) => (
                <tr key={item.id} style={{ borderTop: '1px solid var(--border)' }}>
                  <td style={tableCell}>
                    <div style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      {item.product_name_snapshot}
                      {item.price_source === 'manual' ? <span style={{ ...rentalPill, background: '#fef3c7', color: '#92400e' }}>Özel fiyat{item.catalog_unit_price != null ? ` · katalog ${money(Number(item.catalog_unit_price))}` : ''}</span> : null}
                    </div>
                    <div style={{ marginTop: 2, color: 'var(--text-3)', fontSize: 12 }}>{item.product_code_snapshot}</div>
                  </td>
                  <td style={tableCell}>
                    {item.sale_type === 'rental' ? (
                      <div><span style={rentalPill}>Kiralama</span>{rentalMonths(item.rental_start_date, item.rental_end_date) > 0 ? <div style={{ marginTop: 4, color: 'var(--text-3)', fontSize: 12 }}>{rentalPeriodLabel(item.rental_start_date, item.rental_end_date)}</div> : null}</div>
                    ) : (item.is_recurring ? 'Aylık hizmet' : 'Satış')}
                  </td>
                  <td style={tableCell}>{item.category}</td>
                  <td style={{ ...tableCell, ...numCell }}>{item.quantity}</td>
                  <td style={{ ...tableCell, ...numCell }}>{item.formatted_unit_price}{item.sale_type === 'rental' ? ' / ay' : ''}</td>
                  <td style={{ ...tableCell, ...numCell, fontWeight: 800 }}>{item.formatted_total_price}{(item.sale_type === 'rental' && rentalMonths(item.rental_start_date, item.rental_end_date) <= 0) || (item.sale_type !== 'rental' && item.is_recurring) ? ' / ay' : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
      </section>
    </main>
  );
}

const rentalPill: CSSProperties = { display: 'inline-flex', alignItems: 'center', minHeight: 22, padding: '0 8px', borderRadius: 999, fontSize: 11, fontWeight: 800, background: 'var(--chip-gold-bg)', color: 'var(--chip-gold-color)', border: '1px solid var(--chip-gold-bd)' };

function quoteStatusLabel(status: string, closedReason: string | null) {
  if (status === 'draft') return 'Taslak';
  if (status === 'sent') return 'Gönderildi';
  if (status === 'closed') {
    if (closedReason === 'won') return 'Kapandı · Satışa döndü';
    if (closedReason === 'expired') return 'Kapandı · Süresi doldu';
    if (closedReason === 'no_interest') return 'Kapandı · İlgilenmiyor';
    return 'Kapandı · Kaybedildi';
  }
  return status;
}

function MetaRow({ label, value }: { label: string; value: string }) {
  return <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, paddingBottom: 8, borderBottom: '1px solid var(--border)', fontSize: 13 }}><span style={{ color: 'var(--text-3)' }}>{label}</span><strong style={{ color: 'var(--text)', textAlign: 'right' }}>{value}</strong></div>;
}

function KpiCard({ label, value }: { label: string; value: string }) {
  return <div style={surfaceCard}><div style={miniTitle}>{label}</div><div style={bigValue}>{value}</div></div>;
}

const surface: CSSProperties = { background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 22, padding: 16, boxShadow: 'var(--shadow)' };
const modalBackdrop: CSSProperties = { position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.55)', display: 'grid', placeItems: 'center', padding: 16, zIndex: 50 };
const modalCard: CSSProperties = { background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 22, padding: 18, boxShadow: 'var(--shadow)', width: 'min(560px, 100%)', maxHeight: '90vh', overflowY: 'auto' };
const surfaceCard: CSSProperties = { ...surface, borderRadius: 16, padding: '12px 14px' };
const kpiHint: CSSProperties = { marginTop: 4, color: 'var(--text-3)', fontSize: 12 };
const sectionTitle: CSSProperties = { fontWeight: 800, fontSize: 18 };
const countBadge: CSSProperties = { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', minWidth: 24, height: 22, padding: '0 8px', borderRadius: 999, background: 'var(--chip-indigo-bg, #eef2ff)', color: 'var(--chip-indigo-color, #4338ca)', fontSize: 12, fontWeight: 800 };
const heroPill: CSSProperties = { display: 'inline-flex', alignItems: 'center', minHeight: 26, padding: '0 12px', borderRadius: 999, background: 'rgba(255,255,255,0.14)', border: '1px solid rgba(255,255,255,0.24)', color: 'white', fontSize: 12, fontWeight: 800 };
const numCell: CSSProperties = { textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' };
const miniTitle: CSSProperties = { fontSize: 11, fontWeight: 700, letterSpacing: '.1em', textTransform: 'uppercase', color: 'var(--text-3)' };
const bigValue: CSSProperties = { marginTop: 6, fontSize: 22, fontWeight: 800, color: 'var(--text)', fontVariantNumeric: 'tabular-nums' };
const primaryButton: CSSProperties = { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', minHeight: 42, padding: '0 16px', borderRadius: 14, border: '1px solid #0e6fc7', background: '#0e6fc7', color: 'var(--surface)', fontWeight: 800, cursor: 'pointer' };
const ghostButton: CSSProperties = { minHeight: 42, padding: '0 14px', borderRadius: 14, border: '1px solid #cbd5e1', background: 'var(--surface)', color: 'var(--text)', fontWeight: 700, cursor: 'pointer' };
const ghostLink: CSSProperties = { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', minHeight: 42, padding: '0 16px', borderRadius: 14, border: '1px solid #cbd5e1', background: 'var(--surface)', color: 'var(--text)', fontWeight: 800, textDecoration: 'none' };
const inputStyle: CSSProperties = { minHeight: 42, borderRadius: 14, border: '1px solid #cbd5e1', padding: '0 12px', background: 'var(--surface)', color: 'var(--text)' };
const labelStyle: CSSProperties = { display: 'block', marginBottom: 6, fontSize: 12, fontWeight: 800, color: 'var(--text-3)', letterSpacing: '.05em', textTransform: 'uppercase' };
const readonlyBox: CSSProperties = { minHeight: 42, display: 'flex', alignItems: 'center', borderRadius: 14, border: '1px solid var(--border)', padding: '0 12px', background: 'var(--surface-2)', fontWeight: 800 };
const tableHead: CSSProperties = { textAlign: 'left', padding: '9px 12px', color: 'var(--text-3)', fontWeight: 700, fontSize: 11, letterSpacing: '.06em', textTransform: 'uppercase', background: 'var(--surface-2)', whiteSpace: 'nowrap' };
const tableCell: CSSProperties = { padding: '9px 12px', verticalAlign: 'middle', color: 'var(--text)', fontSize: 13 };
