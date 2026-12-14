export const dynamic = 'force-dynamic';
export const revalidate = 0;

import { NextResponse } from 'next/server';
import { requirePermissionOrThrow } from '@/lib/authz';
import { apiErrorResponse, parseJsonBody } from '@/lib/http/api-error';
import { consignmentCreateSchema, createConsignments } from '@/lib/consignments/server';

// Konsinye cihaz girişi (063). Bir müşteri + model için birden çok seri no tek seferde girilir.
export async function POST(request: Request) {
  try {
    const me = await requirePermissionOrThrow('sale.create');
    const input = await parseJsonBody(request, consignmentCreateSchema);
    const count = await createConsignments(
      { id: me.id, name: String(me.full_name ?? me.email ?? '').trim() || 'Bilinmiyor' },
      input,
    );
    return NextResponse.json({ ok: true, count }, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error, 'Konsinye cihaz kaydedilemedi.');
  }
}
