import { NextResponse } from 'next/server';
import { requireCrmAccessOrThrow } from '@/lib/authz';
import { db } from '@/lib/db';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

// EFT-POS / 507 board (super admin only). Customers + business partners; Bank is_kolu hidden.
// Column = manual musteriler.pos_teblig when set, otherwise derived live from current data:
//   507     <- integration (technical) activity, GMU on a quote, vuk507 sale, or "507/VUK" in activity notes
//   EFT-POS <- "EFT-POS" in activity notes
export async function GET() {
  try {
    const me = await requireCrmAccessOrThrow();
    if (me.role !== 'super_admin') return NextResponse.json({ message: 'Yetkiniz yok.' }, { status: 403 });
    const { rows } = await db.query(
      `with act as (
         select e.musteri_id,
                bool_or(e.activity_scope = 'technical') as integ,
                bool_or(coalesce(e.notlar, '') ~* '(vuk ?507|\\m507\\M)') as n507,
                bool_or(coalesce(e.notlar, '') ~* 'eft[ -]?pos') as neft
           from public.pipeline_eventleri e
          group by e.musteri_id),
       q as (select distinct customer_id from public.quotes where gmu_unit_price is not null),
       s as (select distinct customer_id from public.crm_sales where pos_kind = 'vuk507')
       select m.id::text as id, m.musteri, m.sorumlu, m.pos_teblig as manual,
              (m.customer_type = 'business_partner') as partner,
              (coalesce(a.integ, false) or q.customer_id is not null or s.customer_id is not null or coalesce(a.n507, false)) as d507,
              coalesce(a.neft, false) as deft
         from public.musteriler m
         left join act a on a.musteri_id = m.id
         left join q on q.customer_id = m.id
         left join s on s.customer_id = m.id
        where coalesce(m.is_kolu, '') !~* 'bank'
        order by m.musteri asc`,
    );
    const items = rows.map((r: any) => {
      const derived = r.d507 && r.deft ? 'both' : r.d507 ? 'vuk507' : r.deft ? 'eft_pos' : null;
      return { id: r.id, musteri: r.musteri, sorumlu: r.sorumlu, partner: r.partner, manual: r.manual ?? null, derived, pos_teblig: r.manual ?? derived };
    });
    return NextResponse.json({ items });
  } catch (error: any) {
    return NextResponse.json({ message: error?.message || 'Liste alınamadı.' }, { status: error?.status || 400 });
  }
}
