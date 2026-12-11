import { db } from '@/lib/db';

// Firm-level EFT-POS / 507 (musteriler.pos_teblig, migration 061) follows the firm's sales:
// a sale's pos_kind is merged into the firm value (null -> kind, other kind -> both). Never downgrades.
export async function applySalePosKindToFirm(saleId: string) {
  await db.query(
    `with s as (select customer_id, pos_kind from public.crm_sales where id = $1 and pos_kind in ('eft_pos', 'vuk507'))
     update public.musteriler m
        set pos_teblig = case when m.pos_teblig is null then s.pos_kind else 'both' end,
            updated_at = now()
       from s
      where m.id = s.customer_id
        and coalesce(m.pos_teblig, '') not in (s.pos_kind, 'both')`,
    [saleId],
  );
}

// Firms whose stored value does not cover a kind seen on their sales (shown as a warning).
export function posTebligCovers(value: string | null, kind: string) {
  return value === 'both' || value === kind;
}
