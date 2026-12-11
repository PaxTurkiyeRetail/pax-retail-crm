import { NextResponse } from 'next/server';
import { requireCrmAccessOrThrow } from '@/lib/authz';
import { db } from '@/lib/db';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

// EFT-POS / 507 board (super admin only). Customers + business partners; Bank is_kolu hidden.
// Column = stored musteriler.pos_teblig only. `conflict` flags firms whose sales carry a
// pos_kind the stored value does not cover (e.g. firm says EFT-POS but has a 507 sale).
export async function GET() {
  try {
    const me = await requireCrmAccessOrThrow();
    if (me.role !== 'super_admin') return NextResponse.json({ message: 'Yetkiniz yok.' }, { status: 403 });
    const { rows } = await db.query(
      `with s as (
         select customer_id, array_agg(distinct pos_kind) as kinds
           from public.crm_sales
          where pos_kind in ('eft_pos', 'vuk507')
          group by customer_id)
       select m.id::text as id, m.musteri, m.sorumlu, m.pos_teblig,
              (m.customer_type = 'business_partner') as partner,
              coalesce(s.kinds, '{}') as sale_kinds
         from public.musteriler m
         left join s on s.customer_id = m.id
        where coalesce(m.is_kolu, '') !~* 'bank'
        order by m.musteri asc`,
    );
    const items = rows.map((r: any) => {
      const kinds: string[] = Array.isArray(r.sale_kinds) ? r.sale_kinds : [];
      const value: string | null = r.pos_teblig ?? null;
      const missing = kinds.filter((k) => !(value === 'both' || value === k));
      return {
        id: r.id,
        musteri: r.musteri,
        sorumlu: r.sorumlu,
        partner: r.partner,
        pos_teblig: value,
        sale_kinds: kinds,
        conflict: missing.length > 0,
      };
    });
    return NextResponse.json({ items });
  } catch (error: any) {
    return NextResponse.json({ message: error?.message || 'Liste alınamadı.' }, { status: error?.status || 400 });
  }
}
