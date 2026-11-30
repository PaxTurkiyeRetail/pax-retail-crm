'use client';

// VUK507 GMU (060): teklifte cihaz başı yıllık GMU ücreti + süre. Varsa teklif VUK507 sayılır
// ve kazanılınca satışa kopyalanır.
export type GmuDraft = { enabled: boolean; price: string; currency: string; years: string };

export const emptyGmu = (): GmuDraft => ({ enabled: false, price: '', currency: 'TRY', years: '1' });

const fmt = (n: number) => n.toLocaleString('tr-TR', { maximumFractionDigits: 2 });

export function gmuFromQuote(q: { gmu_unit_price?: unknown; gmu_currency?: unknown; gmu_term_years?: unknown } | null | undefined): GmuDraft {
  if (!q || q.gmu_unit_price == null) return emptyGmu();
  return {
    enabled: true,
    price: String(q.gmu_unit_price),
    currency: String(q.gmu_currency || 'USD'),
    years: q.gmu_term_years ? String(q.gmu_term_years) : '1',
  };
}

export function gmuPayload(d: GmuDraft) {
  const n = d.enabled && d.price.trim() ? Number(d.price.replace(',', '.')) : null;
  const price = n != null && Number.isFinite(n) && n >= 0 ? n : null;
  return {
    gmu_unit_price: price,
    gmu_currency: price != null ? d.currency || 'USD' : null,
    gmu_term_years: price != null ? Number(d.years) || 1 : null,
  };
}

export default function QuoteGmuFields({ value, onChange, devices }: { value: GmuDraft; onChange: (next: GmuDraft) => void; devices: number }) {
  if (!value.enabled) {
    return (
      <div className="pax-card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <h3 style={{ fontSize: 18, fontWeight: 700, margin: 0 }}>🧾 GMU (VUK507)</h3>
          <div style={{ fontSize: 13, color: 'var(--text-3)', marginTop: 4 }}>VUK507 cihazlar için yıllık GMU ücreti eklenebilir.</div>
        </div>
        <button type="button" onClick={() => onChange({ ...value, enabled: true })} className="pax-btn pax-btn-secondary" style={{ fontSize: 14, padding: '8px 16px', minHeight: 36 }}>+ GMU</button>
      </div>
    );
  }
  const unit = Number(value.price.replace(',', '.')) || 0;
  const years = Number(value.years) || 1;
  const yearly = unit * devices;
  return (
    <div className="pax-card" style={{ display: 'grid', gap: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h3 style={{ fontSize: 18, fontWeight: 700, margin: 0 }}>🧾 GMU (VUK507)</h3>
        <button type="button" onClick={() => onChange({ ...value, enabled: false, price: '' })} style={{ padding: '4px 12px', fontSize: 13, background: '#fee2e2', border: '1px solid #fecaca', borderRadius: 'var(--radius-sm)', color: '#991b1b', cursor: 'pointer' }}>Kaldır</button>
      </div>
      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' }}>
        <label style={{ display: 'grid', gap: 6 }}>
          <span className="pax-label">1 cihaz için yıllık ücret</span>
          <input inputMode="decimal" value={value.price} onChange={(e) => onChange({ ...value, price: e.target.value })} className="pax-input" placeholder="Örn. 25" style={{ minHeight: 44 }} />
        </label>
        <label style={{ display: 'grid', gap: 6 }}>
          <span className="pax-label">Para birimi</span>
          <select value={value.currency} onChange={(e) => onChange({ ...value, currency: e.target.value })} className="pax-input" style={{ minHeight: 44 }}>
            <option value="USD">USD</option><option value="TRY">TRY</option><option value="EUR">EUR</option>
          </select>
        </label>
        <label style={{ display: 'grid', gap: 6 }}>
          <span className="pax-label">Sözleşme süresi</span>
          <select value={value.years} onChange={(e) => onChange({ ...value, years: e.target.value })} className="pax-input" style={{ minHeight: 44 }}>
            {[1, 2, 3, 4, 5].map((y) => <option key={y} value={String(y)}>{y} yıl</option>)}
          </select>
        </label>
      </div>
      <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 'var(--radius-sm)', padding: 12 }}>
        {[
          ['GMU uygulanacak cihaz', `${devices} adet`],
          ['Cihaz başı / yıl', `${fmt(unit)} ${value.currency}`],
          ['Yıllık toplam', `${fmt(yearly)} ${value.currency}`],
          [`Sözleşme toplamı (${years} yıl)`, `${fmt(yearly * years)} ${value.currency}`],
        ].map(([label, val]) => (
          <div key={label}>
            <div style={{ fontSize: 12, color: 'var(--text-3)' }}>{label}</div>
            <div style={{ fontSize: 16, fontWeight: 700 }}>{val}</div>
          </div>
        ))}
      </div>
      <div style={{ fontSize: 12, color: 'var(--text-3)' }}>
        Cihaz adedi teklif satırlarındaki toplam cihazdan gelir. Teklif kazanılınca satışa VUK507 olarak geçer; GMU fatura başlangıcından itibaren yıllık faturalanır.
      </div>
    </div>
  );
}
