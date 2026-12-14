import { NextResponse } from 'next/server';
import { routeErrorResponse } from '@/lib/quotes/route-error';
import { requireCrmAccessOrThrow } from '@/lib/authz';
import { getKunyeOptions } from '@/lib/system-parameters';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET() {
  try {
    await requireCrmAccessOrThrow();
    const options = await getKunyeOptions();
    return NextResponse.json({ options });
  } catch (error: any) {
    return routeErrorResponse(error, 'Künye parametreleri alınamadı.');
  }
}
