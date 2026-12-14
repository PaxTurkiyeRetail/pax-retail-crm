export const dynamic = 'force-dynamic';
export const revalidate = 0;

import { NextResponse } from 'next/server';
import { requirePermissionOrThrow, userHasPermission } from '@/lib/authz';
import { apiErrorResponse } from '@/lib/http/api-error';
import { listConsignments } from '@/lib/consignments/server';

// Konsinye cihazlar (063). Görünürlük Satışlar ile aynı kapı: quote.read;
// quote.read.any yoksa yalnız kendi müşterilerindeki cihazlar.
export async function GET() {
  try {
    const me = await requirePermissionOrThrow('quote.read');
    const canSeeAll = userHasPermission(me, 'quote.read.any');
    const ownName = String(me.full_name ?? me.email ?? '').trim();
    const rows = await listConsignments({ owner: canSeeAll ? null : ownName });
    return NextResponse.json(
      {
        rows,
        canSeeAll,
        canCreate: userHasPermission(me, 'sale.create'),
        canEdit: userHasPermission(me, 'quote.update.own') || userHasPermission(me, 'quote.update.any'),
      },
      { headers: { 'Cache-Control': 'no-store, max-age=0' } },
    );
  } catch (error) {
    return apiErrorResponse(error, 'Konsinye cihazlar yüklenemedi.');
  }
}
