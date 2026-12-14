export const dynamic = 'force-dynamic';
export const revalidate = 0;

import { NextResponse } from 'next/server';
import { requireAnyPermissionOrThrow } from '@/lib/authz';
import { apiErrorResponse, parseJsonBody } from '@/lib/http/api-error';
import { consignmentUpdateSchema, updateConsignment } from '@/lib/consignments/server';

// Konsinye cihaz düzenleme / iade / satışa dönüş (063). Kayıt silinmez; durum değişir.
export async function POST(request: Request) {
  try {
    await requireAnyPermissionOrThrow(['quote.update.own', 'quote.update.any']);
    const input = await parseJsonBody(request, consignmentUpdateSchema);
    await updateConsignment(input);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return apiErrorResponse(error, 'Konsinye cihaz güncellenemedi.');
  }
}
