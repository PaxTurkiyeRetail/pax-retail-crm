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
};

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

  if (has('pos_kind') || has('gmu_unit_price') || has('gmu_currency')) {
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
    // GMU yalnız VUK507'de anlamlı.
    if (kind !== 'vuk507') { price = null; currency = null; }
    else if (price != null && !currency) currency = 'USD';
    Object.assign(value, { pos_kind: kind, gmu_unit_price: price, gmu_currency: currency });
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
