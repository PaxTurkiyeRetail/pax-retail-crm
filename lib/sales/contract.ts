// Satış sözleşmesi / faturalama alanları (migration 054).
// Fatura başlangıcı boşsa raporlar satış tarihini kullanır (crm_sales_billing_v).

export type ContractFields = {
  billing_start_date: string | null;
  contract_no: string | null;
  contract_months: number | null;
  /** Sözleşme bitişi; boşsa sözleşme devam ediyor. */
  contract_ended_on: string | null;
  /** Cihaz tipi (058): eft_pos | vuk507. */
  pos_kind?: 'eft_pos' | 'vuk507' | null;
  /** VUK507 yıllık GMU ücreti, cihaz başı (firmaya göre değişir). */
  gmu_unit_price?: number | null;
  gmu_currency?: 'USD' | 'TRY' | 'EUR' | null;
  /** GMU faturalama başlangıcı (boşsa fatura başlangıcı / satış tarihi). */
  gmu_start_date?: string | null;
  /** GMU sözleşme süresi (yıl). */
  gmu_term_years?: number | null;
};

/** GMU dönemi: başlangıç, bitiş (son gün), sıradaki yenileme, toplam tutar. */
export function gmuSchedule(input: {
  gmu_start_date?: string | null; billing_start_date?: string | null; sale_date?: string | null;
  gmu_term_years?: number | null; gmu_unit_price?: number | null; device_count?: number | null;
}, today = new Date().toISOString().slice(0, 10)) {
  const start = [input.gmu_start_date, input.billing_start_date, input.sale_date]
    .map((v) => String(v ?? '').slice(0, 10)).find((v) => ISO.test(v)) ?? null;
  const years = input.gmu_term_years ?? null;
  const end = start && years ? contractEndDate(start, years * 12) : null;
  let next: string | null = null;
  if (start) {
    const [y, m, d] = start.split('-').map(Number);
    for (let k = 1; k <= 50; k += 1) {
      const candidate = new Date(Date.UTC(y + k, m - 1, d)).toISOString().slice(0, 10);
      if (end && candidate > end) break;
      if (candidate >= today) { next = candidate; break; }
    }
  }
  const yearly = (input.gmu_unit_price ?? 0) * (input.device_count ?? 0);
  return { start, end, next, yearly, total: years ? yearly * years : null };
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Gövdeden gelen sözleşme alanlarını doğrular. Gönderilmeyen alan `current` değerini korur.
 * Hata varsa `{ error }` döner.
 */
export function parseContractFields(
  body: Record<string, unknown>,
  current: Partial<ContractFields> = {},
): { value: ContractFields } | { error: string } {
  const has = (key: string) => Object.prototype.hasOwnProperty.call(body, key);

  let billing = current.billing_start_date ?? null;
  if (has('billing_start_date')) {
    const raw = String(body.billing_start_date ?? '').trim().slice(0, 10);
    if (raw && !ISO.test(raw)) return { error: 'Fatura başlangıç tarihi geçersiz.' };
    billing = raw || null;
  }

  let contractNo = current.contract_no ?? null;
  if (has('contract_no')) contractNo = String(body.contract_no ?? '').trim().slice(0, 80) || null;

  let months = current.contract_months ?? null;
  if (has('contract_months')) {
    const raw = body.contract_months;
    if (raw == null || String(raw).trim() === '') months = null;
    else {
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 1 || n > 240) return { error: 'Sözleşme süresi 1-240 ay arasında olmalı.' };
      months = n;
    }
  }

  let ended = current.contract_ended_on ?? null;
  if (has('contract_ended_on')) {
    const raw = String(body.contract_ended_on ?? '').trim().slice(0, 10);
    if (raw && !ISO.test(raw)) return { error: 'Sözleşme bitiş tarihi geçersiz.' };
    ended = raw || null;
  }
  if (ended && billing && ended < billing) return { error: 'Sözleşme bitişi fatura başlangıcından önce olamaz.' };

  const value: ContractFields = { billing_start_date: billing, contract_no: contractNo, contract_months: months, contract_ended_on: ended };

  if (['pos_kind', 'gmu_unit_price', 'gmu_currency', 'gmu_start_date', 'gmu_term_years'].some(has)) {
    let kind = current.pos_kind ?? null;
    if (has('pos_kind')) {
      const raw = String(body.pos_kind ?? '').trim();
      if (raw && raw !== 'eft_pos' && raw !== 'vuk507') return { error: 'Cihaz tipi geçersiz.' };
      kind = (raw || null) as 'eft_pos' | 'vuk507' | null;
    }
    let price = current.gmu_unit_price ?? null;
    if (has('gmu_unit_price')) {
      const raw = body.gmu_unit_price;
      if (raw == null || String(raw).trim() === '') price = null;
      else {
        const n = Number(String(raw).replace(',', '.'));
        if (!Number.isFinite(n) || n < 0) return { error: 'GMU ücreti geçersiz.' };
        price = Math.round(n * 100) / 100;
      }
    }
    let currency = current.gmu_currency ?? null;
    if (has('gmu_currency')) {
      const raw = String(body.gmu_currency ?? '').trim().toUpperCase();
      if (raw && !['USD', 'TRY', 'EUR'].includes(raw)) return { error: 'GMU para birimi geçersiz.' };
      currency = (raw || null) as 'USD' | 'TRY' | 'EUR' | null;
    }
    let gmuStart = current.gmu_start_date ?? null;
    if (has('gmu_start_date')) {
      const raw = String(body.gmu_start_date ?? '').trim().slice(0, 10);
      if (raw && !ISO.test(raw)) return { error: 'GMU başlangıç tarihi geçersiz.' };
      gmuStart = raw || null;
    }
    let term = current.gmu_term_years ?? null;
    if (has('gmu_term_years')) {
      const raw = body.gmu_term_years;
      if (raw == null || String(raw).trim() === '') term = null;
      else {
        const n = Number(raw);
        if (!Number.isInteger(n) || n < 1 || n > 10) return { error: 'GMU süresi 1-10 yıl olmalı.' };
        term = n;
      }
    }
    // GMU yalnız VUK507'de anlamlı.
    if (kind !== 'vuk507') { price = null; currency = null; gmuStart = null; term = null; }
    else if (price != null && !currency) currency = 'USD';
    Object.assign(value, { pos_kind: kind, gmu_unit_price: price, gmu_currency: currency, gmu_start_date: gmuStart, gmu_term_years: term });
  }

  return { value };
}

/** Fatura başlangıcı (yoksa satış tarihi) + süre → sözleşme bitişi (son gün). */
export function contractEndDate(billingOrSaleDate: string | null, months: number | null): string | null {
  if (!billingOrSaleDate || !ISO.test(billingOrSaleDate) || !months) return null;
  const [y, m, d] = billingOrSaleDate.split('-').map(Number);
  // Postgres `date + interval 'n months'` ile aynı: ay sonu taşarsa ayın son gününe kırpılır.
  const lastDay = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  const end = new Date(Date.UTC(y, m - 1 + months, Math.min(d, lastDay)));
  end.setUTCDate(end.getUTCDate() - 1);
  return end.toISOString().slice(0, 10);
}
