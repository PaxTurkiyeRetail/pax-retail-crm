import { NextResponse } from 'next/server';
import { routeErrorResponse } from '@/lib/quotes/route-error';
import { requirePermissionOrThrow, userHasPermission } from '@/lib/authz';
import { createPgAdminClient } from '@/lib/pg/admin';
import { addDaysToIsoDate, buildQuoteSummaryText, ensureCustomerExistsOrThrow, getQuoteCatalog, getTurkeyTodayIso, isMissingRelationError, resolveQuoteLines, type QuoteLineInput } from '@/lib/quotes/service';
import { createQuoteTransaction } from '@/lib/quotes/write-service';
import { parseQuoteGmu, saveQuoteGmu } from '@/lib/quotes/gmu';
import { assertActiveParameterValue } from '@/lib/system-parameters';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

type Body = {
  customer_id?: string;
  opportunity_title?: string | null;
  probability?: number;
  items?: QuoteLineInput[];
  save_mode?: 'draft' | 'sent';
  note?: string | null;
};

export async function POST(request: Request) {
  try {
    const me = await requirePermissionOrThrow('quote.create');
    const body = (await request.json().catch(() => ({}))) as Body;
    const customerId = String(body.customer_id ?? '').trim();
    const probability = Number(body.probability ?? 0);
    const items = Array.isArray(body.items) ? body.items : [];
    const saveMode = body.save_mode === 'sent' ? 'sent' : 'draft';
    const opportunityTitle = String(body.opportunity_title ?? '').trim() || null;
    const note = String(body.note ?? '').trim() || null;

    if (!customerId) return NextResponse.json({ message: 'Müşteri seçimi zorunlu.' }, { status: 400 });
    if (!Number.isInteger(probability) || probability < 0 || probability > 100) return NextResponse.json({ message: 'Olasılık 0-100 arasında tam sayı olmalı.' }, { status: 400 });
    await assertActiveParameterValue('quote_probability', String(probability));
    if (note && note.length > 2000) return NextResponse.json({ message: 'Not en fazla 2000 karakter olabilir.' }, { status: 400 });
    if (opportunityTitle && opportunityTitle.length > 200) return NextResponse.json({ message: 'Fırsat başlığı en fazla 200 karakter olabilir.' }, { status: 400 });
    if (!items.length) return NextResponse.json({ message: 'En az bir teklif satırı girilmeli.' }, { status: 400 });
    const gmu = parseQuoteGmu(body as Record<string, unknown>);
    if ('error' in gmu) return NextResponse.json({ message: gmu.error }, { status: 400 });

    const admin = createPgAdminClient();
    await ensureCustomerExistsOrThrow({ admin, customerId });
    if (!userHasPermission(me, 'customer.read.any')) {
      const { data: customer } = await admin.from('musteriler').select('owner_user_id').eq('id', customerId).maybeSingle();
      if (String(customer?.owner_user_id ?? '') !== me.id) return NextResponse.json({ message: 'Bu müşteri için teklif oluşturma yetkiniz yok.' }, { status: 403 });
    }

    const catalog = await getQuoteCatalog(admin);
    const resolved = resolveQuoteLines(items, catalog, { allowManualPrice: userHasPermission(me, 'quote.price.override') });
    const proposalDate = getTurkeyTodayIso();
    const validUntil = addDaysToIsoDate(proposalDate, 15);
    const followUpDate = addDaysToIsoDate(proposalDate, 30);
    const ownerName = String(me.full_name ?? '').trim();

    const quote = await createQuoteTransaction({
      customerId,
      opportunityTitle,
      probability,
      note,
      status: saveMode,
      ownerName,
      ownerEmail: me.email,
      ownerUserId: me.id,
      dates: { proposalDate, validUntil, followUpDate },
      totals: resolved,
      items: resolved.items,
      summaryText: buildQuoteSummaryText(resolved.items.map((item) => ({ product_name: item.product_name, quantity: item.quantity }))),
    });
    if (gmu.gmu_unit_price != null) await saveQuoteGmu(String(quote.id), gmu);

    return NextResponse.json({ ok: true, id: quote.id, quote_no: quote.quote_no, status: quote.status, activity_id: quote.activity_id });
  } catch (e: any) {
    if (isMissingRelationError(e)) return NextResponse.json({ message: 'Teklif modülü kurulmamış; yöneticinize başvurun.' }, { status: 400 });
    return routeErrorResponse(e, 'Teklif oluşturulamadı.');
  }
}
