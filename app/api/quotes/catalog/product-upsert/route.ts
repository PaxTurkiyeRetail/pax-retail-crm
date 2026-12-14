import { NextResponse } from 'next/server';
import { routeErrorResponse } from '@/lib/quotes/route-error';
import { revalidatePath } from 'next/cache';
import { requireQuoteCatalogAccessOrThrow } from '@/lib/authz';
import { createPgAdminClient } from '@/lib/pg/admin';
import { normalizeQuoteSpecs, normalizeUsageType } from '@/lib/quotes/catalog';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

type Body = {
  id?: string;
  code?: string;
  name?: string;
  category?: string;
  product_type?: 'device' | 'bundle' | 'recurring' | 'peripheral';
  unit_label?: string;
  currency?: string;
  is_recurring?: boolean;
  billing_period?: 'one_time' | 'monthly';
  description?: string | null;
  specs?: unknown;
  specsText?: string;
  sort_order?: number;
  is_active?: boolean;
  /** Kiralama tarifesi (USD/ay, KDV hariç); null/boş = kiralanamaz. */
  rental_monthly_price?: number | string | null;
  /** Kullanım tipi: both | sale | rental. */
  usage_type?: string;
  /** Kiralama taahhüt süresi (ay). */
  rental_min_months?: number | string | null;
  /** Kiralama tek seferlik kurulum bedeli (USD). */
  rental_setup_fee?: number | string | null;
};

export async function POST(request: Request) {
  try {
    await requireQuoteCatalogAccessOrThrow();
    const body = (await request.json().catch(() => ({}))) as Body;
    const code = String(body.code ?? '').trim().toUpperCase();
    const name = String(body.name ?? '').trim();
    if (!code || !name) return NextResponse.json({ message: 'Kod ve ürün adı zorunlu.' }, { status: 400 });
    if (code.length > 200) return NextResponse.json({ message: 'Ürün kodu en fazla 200 karakter olabilir.' }, { status: 400 });
    if (name.length > 300) return NextResponse.json({ message: 'Ürün adı en fazla 300 karakter olabilir.' }, { status: 400 });

    const normalizedSpecs = normalizeQuoteSpecs(body.specs ?? body.specsText ?? '');
    const rentalRaw = body.rental_monthly_price == null || String(body.rental_monthly_price).trim() === '' ? null : Number(body.rental_monthly_price);
    if (rentalRaw != null && (!Number.isFinite(rentalRaw) || rentalRaw <= 0)) {
      return NextResponse.json({ message: 'Aylık kira pozitif bir sayı olmalı (boş = kiralanamaz).' }, { status: 400 });
    }

    const usageType = normalizeUsageType(body.usage_type);
    if (usageType === 'rental' && rentalRaw == null) {
      return NextResponse.json({ message: 'Sadece Kiralama ürününde aylık kira zorunlu.' }, { status: 400 });
    }
    if (usageType === 'rental' && body.is_recurring) {
      return NextResponse.json({ message: 'Aylık hizmet (recurring) ürünü kiralamaya açılamaz.' }, { status: 400 });
    }

    const optionalNumber = (value: unknown) => (value == null || String(value).trim() === '' ? null : Number(value));
    const sellsAsRental = usageType !== 'sale' && !body.is_recurring;
    const minMonths = sellsAsRental ? optionalNumber(body.rental_min_months) : null;
    const setupFee = sellsAsRental ? optionalNumber(body.rental_setup_fee) : null;
    if (minMonths != null && (!Number.isInteger(minMonths) || minMonths < 1 || minMonths > 120)) {
      return NextResponse.json({ message: 'Taahhüt süresi 1-120 ay arası tam sayı olmalı.' }, { status: 400 });
    }
    if (setupFee != null && (!Number.isFinite(setupFee) || setupFee < 0)) {
      return NextResponse.json({ message: 'Kurulum bedeli negatif olamaz.' }, { status: 400 });
    }

    const payload = {
      usage_type: usageType,
      rental_min_months: minMonths,
      rental_setup_fee: setupFee,
      code,
      name,
      category: String(body.category ?? '').trim() || 'EFT POS',
      product_type: body.product_type ?? 'device',
      unit_label: String(body.unit_label ?? '').trim() || 'adet',
      currency: String(body.currency ?? '').trim().toUpperCase() || 'USD',
      is_recurring: Boolean(body.is_recurring),
      billing_period: body.billing_period ?? (body.is_recurring ? 'monthly' : 'one_time'),
      description: String(body.description ?? '').trim() || null,
      specs: JSON.stringify(normalizedSpecs),
      sort_order: Number(body.sort_order ?? 100),
      is_active: body.is_active !== false,
      rental_monthly_price: usageType === 'sale' || body.is_recurring ? null : rentalRaw,
    };

    const admin = createPgAdminClient();
    const query = admin.from('quote_products');
    if (body.id) {
      const { data, error } = await query.update(payload).eq('id', body.id).select('*').single();
      if (error) return NextResponse.json({ message: error.message }, { status: 400 });
      revalidatePath('/crm/quotes/catalog');
      revalidatePath('/crm/quotes/new');
      return NextResponse.json({ ok: true, product: data });
    }

    const { data, error } = await query.insert(payload).select('*').single();
    if (error) return NextResponse.json({ message: error.message }, { status: 400 });
    revalidatePath('/crm/quotes/catalog');
    revalidatePath('/crm/quotes/new');
    return NextResponse.json({ ok: true, product: data });
  } catch (e: any) {
    return routeErrorResponse(e, 'Ürün kaydedilemedi.');
  }
}
