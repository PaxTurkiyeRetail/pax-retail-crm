import { NextResponse } from 'next/server';
import { routeErrorResponse } from '@/lib/quotes/route-error';
import { requirePermissionOrThrow, userHasPermission } from '@/lib/authz';
import { createPgAdminClient } from '@/lib/pg/admin';
import { addDaysToIsoDate, getTurkeyTodayIso, isMissingRelationError } from '@/lib/quotes/service';
import { isReportOnlyCustomer } from '@/lib/report-only-customers';
import { applyQuoteScopeFilters, readQuoteScopeFilters } from '../quote-filters';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

function formatState(validUntil: string | null, followUpDate: string | null) {
  const today = getTurkeyTodayIso();
  if (followUpDate && followUpDate < today) return 'overdue';
  if (followUpDate && followUpDate <= addDaysToIsoDate(today, 3)) return 'approaching';
  if (validUntil && validUntil < today) return 'expired';
  return 'on_track';
}

function parsePositiveInt(value: string | null, fallback: number) {
  const parsed = Number(value ?? '');
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

export async function GET(request: Request) {
  try {
    const me = await requirePermissionOrThrow('quote.read');
    const admin = createPgAdminClient();
    const url = new URL(request.url);
    const q = String(url.searchParams.get('q') ?? '').trim().toLocaleLowerCase('tr');
    const status = String(url.searchParams.get('status') ?? '').trim().toLowerCase();
    const page = parsePositiveInt(url.searchParams.get('page'), 1);
    const pageSize = Math.min(parsePositiveInt(url.searchParams.get('pageSize'), 20), 100);
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;

    let quoteQuery = admin
      .from('quotes')
      .select('id,quote_no,opportunity_title,proposal_date,valid_until,follow_up_date,probability,status,closed_reason,loss_reason_key,owner_name,total_device_count,total_amount,customer_id,created_at', { count: q ? undefined : 'exact' })
      .order('created_at', { ascending: false });
    let ownersQuery = admin.from('quotes').select('owner_name').limit(5000);

    if (!userHasPermission(me, 'quote.read.any')) {
      quoteQuery = quoteQuery.eq('owner_user_id', me.id);
      ownersQuery = ownersQuery.eq('owner_user_id', me.id);
    }

    if (status) quoteQuery = quoteQuery.ilike('status', status);
    const scoped = await applyQuoteScopeFilters(quoteQuery, admin, me, readQuoteScopeFilters(url));
    if (scoped.error) return NextResponse.json({ message: scoped.error }, { status: 500 });
    quoteQuery = scoped.query;

    // Arama modunda müşteri/ürün özetinde de filtre olabildiği için önce sınırlı havuz alıp
    // uygulama katmanında süzüyoruz. Normal modda gerçek server-side pagination çalışır.
    if (q) {
      quoteQuery = quoteQuery.limit(1000);
    } else {
      quoteQuery = quoteQuery.range(from, to);
    }

    const [{ data: quotes, error, count }, { data: ownerRows, error: ownerError }] = await Promise.all([quoteQuery, ownersQuery]);

    if (error || ownerError) {
      const relationError = error ?? ownerError;
      if (relationError && isMissingRelationError(relationError)) {
        return NextResponse.json({ rows: [], ownerOptions: [], onboardingNeeded: true, message: 'quote_module_not_setup', total: 0, page, pageSize });
      }
      return NextResponse.json({ message: (error ?? ownerError)?.message || 'Teklif listesi alınamadı.' }, { status: 500 });
    }

    const ownerOptions = Array.from(new Set<string>((ownerRows ?? []).map((row: any) => String(row.owner_name ?? '').trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'tr'));

    const quoteRows = quotes ?? [];
    if (!quoteRows.length) return NextResponse.json({ rows: [], ownerOptions, onboardingNeeded: false, total: 0, page, pageSize });

    const customerIds = Array.from(new Set(quoteRows.map((row: any) => row.customer_id).filter(Boolean)));
    const quoteIds = quoteRows.map((row: any) => row.id);

    const [{ data: customers }, { data: items }] = await Promise.all([
      customerIds.length ? admin.from('musteriler').select('id,musteri,sektor,sorumlu').in('id', customerIds) : Promise.resolve({ data: [] }),
      quoteIds.length ? admin.from('quote_items').select('quote_id,product_name_snapshot,product_code_snapshot,quantity,total_price,is_recurring,sale_type,rental_start_date,rental_end_date').in('quote_id', quoteIds).order('line_no', { ascending: true }) : Promise.resolve({ data: [] }),
    ]);

    const customerMap = new Map((customers ?? []).filter((row: any) => !isReportOnlyCustomer(row)).map((row: any) => [row.id, row]));
    const itemsByQuote = new Map<string, any[]>();
    (items ?? []).forEach((item: any) => {
      const list = itemsByQuote.get(item.quote_id) ?? [];
      list.push(item);
      itemsByQuote.set(item.quote_id, list);
    });

    // Satışa dönüşen teklifler: teklif listesinde yeşil durumla görünür ve
    // satış kaydının güncel adedi/tutarı yanında gösterilir (teklif değişmez).
    const saleByQuote = new Map<string, any>();
    if (quoteIds.length) {
      const { data: sales } = await admin
        .from('crm_sales')
        .select('id,quote_id,device_count,amount,status,sale_date')
        .in('quote_id', quoteIds);
      (sales ?? []).forEach((sale: any) => saleByQuote.set(String(sale.quote_id), sale));
    }

    let rows = quoteRows.map((quote: any) => {
      const itemRows = itemsByQuote.get(quote.id) ?? [];
      const customer = customerMap.get(quote.customer_id) ?? null;
      const summary = itemRows.slice(0, 2).map((item) => `${item.quantity} ${item.product_code_snapshot || item.product_name_snapshot}`).join(' + ');
      const weightedAmount = Math.round(Number(quote.total_amount ?? 0) * (Number(quote.probability ?? 0) / 100));
      return {
        ...quote,
        customer,
        items: itemRows,
        summary,
        weighted_amount: weightedAmount,
        health_state: formatState(quote.valid_until, quote.follow_up_date),
        sale: saleByQuote.get(String(quote.id)) ?? null,
        // Kiralama satırı var mı (08.09) — listede rozet olarak gösterilir.
        rental: (() => {
          const rentalLines = itemRows.filter((item) => String(item.sale_type ?? 'sale') === 'rental');
          if (!rentalLines.length) return null;
          const starts = rentalLines.map((item) => String(item.rental_start_date ?? '').slice(0, 10)).filter(Boolean).sort();
          const ends = rentalLines.map((item) => String(item.rental_end_date ?? '').slice(0, 10)).filter(Boolean).sort();
          return { lines: rentalLines.length, all: rentalLines.length === itemRows.length, start: starts[0] ?? null, end: ends[ends.length - 1] ?? null };
        })(),
      };
    });

    if (q) {
      rows = rows.filter((row: any) => {
        const haystack = [row.quote_no, row.opportunity_title, row.owner_name, row.customer?.musteri, row.summary, row.status, row.closed_reason].join(' ').toLocaleLowerCase('tr');
        return haystack.includes(q);
      });
    }

    const total = q ? rows.length : Number(count ?? rows.length);
    const pagedRows = q ? rows.slice(from, from + pageSize) : rows;

    return NextResponse.json({ rows: pagedRows, ownerOptions, onboardingNeeded: false, total, page, pageSize });
  } catch (e: any) {
    return routeErrorResponse(e, 'Teklif listesi alınamadı.');
  }
}
