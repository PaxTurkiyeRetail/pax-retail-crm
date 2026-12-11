import { NextResponse } from 'next/server';
import { requireCrmAccessOrThrow } from '@/lib/authz';
import { db } from '@/lib/db';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

// EFT-POS / 507 board (super admin only). Business partners excluded.
export async function GET() {
  try {
    const me = await requireCrmAccessOrThrow();
    if (me.role !== 'super_admin') return NextResponse.json({ message: 'Yetkiniz yok.' }, { status: 403 });
    const { rows } = await db.query(
      `select id::text as id, musteri, sorumlu, pos_teblig
         from public.musteriler
        where coalesce(customer_type, '') <> 'business_partner'
        order by musteri asc`,
    );
    return NextResponse.json({ items: rows });
  } catch (error: any) {
    return NextResponse.json({ message: error?.message || 'Liste alınamadı.' }, { status: error?.status || 400 });
  }
}
