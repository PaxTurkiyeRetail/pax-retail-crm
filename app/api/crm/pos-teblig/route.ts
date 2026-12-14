import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { assertOwnedResourceAccess, requireCrmAccessOrThrow } from '@/lib/authz';
import { createPgAdminClient } from '@/lib/pg/admin';
import { tryRecordAuditEvent } from '@/lib/audit';
import { isPosTeblig } from '@/lib/pos-teblig';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

// Activity form asks: does this firm still need an EFT-POS / 507 choice? (banks exempt)
export async function GET(req: Request) {
  try {
    await requireCrmAccessOrThrow();
    const musteriId = new URL(req.url).searchParams.get('musteriId')?.trim();
    if (!musteriId) return NextResponse.json({ message: 'Müşteri bilgisi eksik. Sayfayı yenileyip tekrar deneyin.' }, { status: 400 });
    const { data } = await createPgAdminClient().from('musteriler').select('pos_teblig,is_kolu').eq('id', musteriId).maybeSingle();
    const posTeblig = (data as any)?.pos_teblig ?? null;
    return NextResponse.json({ pos_teblig: posTeblig, required: Boolean(data) && !posTeblig && !/bank/i.test(String((data as any)?.is_kolu ?? '')) });
  } catch (error: any) {
    return NextResponse.json({ message: error?.message || 'Okunamadı.' }, { status: error?.status || 400 });
  }
}

// EFT-POS / 507 — single-field update from the künye card badge (same pattern as /api/crm/is-kolu).
export async function POST(req: Request) {
  try {
    const me = await requireCrmAccessOrThrow();
    const body = (await req.json().catch(() => ({}))) as { musteriId?: unknown; pos_teblig?: unknown };
    const musteriId = String(body.musteriId ?? '').trim();
    if (!musteriId) return NextResponse.json({ message: 'Müşteri bilgisi eksik. Sayfayı yenileyip tekrar deneyin.' }, { status: 400 });
    const raw = String(body.pos_teblig ?? '').trim();
    if (raw && !isPosTeblig(raw)) return NextResponse.json({ message: 'Geçersiz EFT-POS / 507 seçimi.' }, { status: 400 });
    const value = raw || null;

    const admin = createPgAdminClient();
    const { data: current, error: readError } = await admin
      .from('musteriler')
      .select('id,musteri,sorumlu,owner_user_id,pos_teblig')
      .eq('id', musteriId)
      .maybeSingle();
    if (readError) return NextResponse.json({ message: readError.message }, { status: 500 });
    if (!current) return NextResponse.json({ message: 'Müşteri bulunamadı.' }, { status: 404 });

    try {
      assertOwnedResourceAccess({ user: me, resource: current, ownPermission: 'customer.update.own', anyPermission: 'customer.update.any' });
    } catch {
      return NextResponse.json({ message: 'Müşteri bulunamadı veya erişim yetkiniz yok.' }, { status: 404 });
    }

    const { error: updateError } = await admin
      .from('musteriler')
      .update({ pos_teblig: value, updated_at: new Date().toISOString() })
      .eq('id', musteriId);
    if (updateError) return NextResponse.json({ message: updateError.message }, { status: 400 });

    await tryRecordAuditEvent({
      actorId: me.id,
      actorEmail: me.email,
      action: 'customer.updated',
      resourceType: 'customer',
      resourceId: musteriId,
      before: { pos_teblig: (current as any).pos_teblig ?? null },
      after: { pos_teblig: value },
    });

    revalidatePath(`/crm/${musteriId}`);
    revalidatePath('/crm/customers');
    return NextResponse.json({ ok: true, pos_teblig: value });
  } catch (error: any) {
    return NextResponse.json({ message: error?.message || 'EFT-POS / 507 güncellenemedi.' }, { status: error?.status || 400 });
  }
}
