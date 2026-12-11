import { db } from '@/lib/db';

// VUK507 GMU on quotes (migration 060). Copied to crm_sales when the quote is won.
export type QuoteGmu = { gmu_unit_price: number | null; gmu_currency: string | null; gmu_term_years: number | null };

export function parseQuoteGmu(body: Record<string, unknown>): QuoteGmu | { error: string } {
  const raw = body.gmu_unit_price;
  if (raw == null || raw === '') return { gmu_unit_price: null, gmu_currency: null, gmu_term_years: null };
  const price = Number(raw);
  if (!Number.isFinite(price) || price < 0) return { error: 'GMU ücreti geçersiz.' };
  const currency = String(body.gmu_currency ?? 'USD');
  if (!['USD', 'TRY', 'EUR'].includes(currency)) return { error: 'GMU para birimi geçersiz.' };
  const years = Number(body.gmu_term_years ?? 1);
  if (!Number.isInteger(years) || years < 1 || years > 10) return { error: 'GMU süresi 1-10 yıl olmalı.' };
  return { gmu_unit_price: Math.round(price * 100) / 100, gmu_currency: currency, gmu_term_years: years };
}

export async function saveQuoteGmu(quoteId: string, gmu: QuoteGmu) {
  await db.query(
    'update public.quotes set gmu_unit_price = $2, gmu_currency = $3, gmu_term_years = $4 where id = $1',
    [quoteId, gmu.gmu_unit_price, gmu.gmu_currency, gmu.gmu_term_years],
  );
  if (gmu.gmu_unit_price == null) return;
  // GMU on a quote means the firm works under 507: null -> vuk507, eft_pos -> both (migration 061).
  await db.query(
    `update public.musteriler m
        set pos_teblig = case when m.pos_teblig = 'eft_pos' then 'both' else 'vuk507' end,
            updated_at = now()
       from public.quotes q
      where q.id = $1 and m.id = q.customer_id
        and coalesce(m.pos_teblig, '') not in ('vuk507', 'both')`,
    [quoteId],
  );
}

// Sale fields for the won upsert; empty when the quote has no GMU so sale-side edits stay intact.
export function saleGmuFromQuote(q: Record<string, unknown>) {
  if (q.gmu_unit_price == null) return {};
  return {
    pos_kind: 'vuk507',
    gmu_unit_price: Number(q.gmu_unit_price),
    gmu_currency: String(q.gmu_currency ?? 'USD'),
    gmu_term_years: Number(q.gmu_term_years ?? 1) || 1,
  };
}
