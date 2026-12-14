import { NextResponse } from 'next/server';
import { routeErrorResponse } from '@/lib/quotes/route-error';
import { revalidatePath } from 'next/cache';
import { assertOwnedResourceAccess, requireCrmAccessOrThrow, userHasPermission } from '@/lib/authz';
import { createPgAdminClient } from '@/lib/pg/admin';
import { buildQuoteActivityNote, buildQuoteSummaryText, getQuoteCatalog, getQuoteDetailById, isMissingRelationError, normalizeDateOnly, resolveQuoteLines, type QuoteLineInput } from '@/lib/quotes/service';
import { tryRecordAuditEvent } from '@/lib/audit';
import { updateQuoteTransaction } from '@/lib/quotes/write-service';
import { parseQuoteGmu, saveQuoteGmu } from '@/lib/quotes/gmu';
import { assertActiveParameterValue } from '@/lib/system-parameters';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

type Body = {
  quote_id?: string;
  opportunity_title?: string | null;
  probability?: number;
  note?: string | null;
  items?: QuoteLineInput[];
};

export async function POST(request: Request) {
  try {
    const me = await requireCrmAccessOrThrow();
    const body = (await request.json().catch(() => ({}))) as Body;
    const quoteId = String(body.quote_id ?? '').trim();
    const probability = Number(body.probability ?? 0);
    const items = Array.isArray(body.items) ? body.items : [];
    const opportunityTitle = String(body.opportunity_title ?? '').trim() || null;
    const note = String(body.note ?? '').trim() || null;

    if (!quoteId) return NextResponse.json({ message: 'Teklif seçilmeli.' }, { status: 400 });
    if (!Number.isInteger(probability) || probability < 0 || probability > 100) return NextResponse.json({ message: 'Olasılık 0-100 arasında tam sayı olmalı.' }, { status: 400 });
    await assertActiveParameterValue('quote_probability', String(probability));
    if (!items.length) return NextResponse.json({ message: 'En az bir teklif satırı girilmeli.' }, { status: 400 });
    // GMU only touched when the client sends the field (older clients keep the stored value).
    const gmu = 'gmu_unit_price' in body ? parseQuoteGmu(body as Record<string, unknown>) : null;
    if (gmu && 'error' in gmu) return NextResponse.json({ message: gmu.error }, { status: 400 });

    const admin = createPgAdminClient();
    const existing = await getQuoteDetailById(admin, quoteId);
    if (!existing) return NextResponse.json({ message: 'Teklif bulunamadı.' }, { status: 404 });
    assertOwnedResourceAccess({ user: me, resource: existing, ownPermission: 'quote.update.own', anyPermission: 'quote.update.any' });
    const catalog = await getQuoteCatalog(admin);
    const existingManual = ((existing as any).items ?? [])
      .filter((row: any) => row.price_source === 'manual')
      .map((row: any) => ({ product_id: String(row.product_id), unit_price: Number(row.unit_price) }));
    const resolved = resolveQuoteLines(items, catalog, {
      allowManualPrice: userHasPermission(me, 'quote.price.override'),
      existingManual,
    });
    const summaryText = buildQuoteSummaryText(resolved.items.map((item) => ({ product_name: item.product_name, quantity: item.quantity })));
    await updateQuoteTransaction({
      quoteId,
      opportunityTitle,
      probability,
      note,
      totals: resolved,
      items: resolved.items,
      actorEmail: me.email,
      activityNote: (quote) => buildQuoteActivityNote({
        quoteNo: quote.quote_no,
        summaryText,
        validUntil: normalizeDateOnly(quote.valid_until, null),
      }),
    });
    if (gmu) await saveQuoteGmu(quoteId, gmu);
    await tryRecordAuditEvent({ actorId: me.id, actorEmail: me.email, action: 'quote.updated', resourceType: 'quote', resourceId: quoteId, before: existing });

    revalidatePath('/crm/quotes');
    revalidatePath(`/crm/quotes/${quoteId}`);
    return NextResponse.json({ ok: true });
  } catch (e: any) {
    if (isMissingRelationError(e)) return NextResponse.json({ message: 'Teklif modülü kurulmamış; yöneticinize başvurun.' }, { status: 400 });
    return routeErrorResponse(e, 'Teklif güncellenemedi.');
  }
}
