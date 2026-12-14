import { NextResponse } from 'next/server';
import { routeErrorResponse } from '@/lib/quotes/route-error';
import { requireAnyPermissionOrThrow, userHasPermission } from '@/lib/authz';
import { db } from '@/lib/db';
import { createPgAdminClient } from '@/lib/pg/admin';
import { getQuoteCatalog } from '@/lib/quotes/service';
import { FORECAST_MONTHS, getForecastParameterOptions, isMissingForecastRelation, toPositiveInt } from '@/lib/forecast';
import { parseForecastPricing, type ForecastPricing } from '@/lib/forecast-pricing';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

type ForecastItem = {
  product_id?: string;
  quantity?: number | string;
  forecast_year?: number | string;
  forecast_month?: number | string;
  sales_channel?: string;
  probability?: number | string;
  note?: string | null;
  /** 045: satış / kiralama + fiyat + Retail planı. Gönderilmezse 'sale', null, null, true. */
  sale_type?: string;
  unit_price?: number | string | null;
  rental_monthly_price?: number | string | null;
  include_in_retail_plan?: boolean | string | null;
};

type Body = ForecastItem & {
  customer_id?: string;
  items?: ForecastItem[];
};

function validYear(value: number) {
  return Number.isFinite(value) && value >= 2024 && value <= 2100;
}

function normalizeItems(body: Body): ForecastItem[] {
  if (Array.isArray(body.items) && body.items.length) return body.items;
  return [{
    product_id: body.product_id,
    quantity: body.quantity,
    forecast_year: body.forecast_year,
    forecast_month: body.forecast_month,
    sales_channel: body.sales_channel,
    probability: body.probability,
    note: body.note,
    sale_type: body.sale_type,
    unit_price: body.unit_price,
    rental_monthly_price: body.rental_monthly_price,
    include_in_retail_plan: body.include_in_retail_plan,
  }];
}

export async function POST(request: Request) {
  try {
    const me = await requireAnyPermissionOrThrow(['forecast.write.own', 'forecast.write.any']);
    const body = (await request.json().catch(() => ({}))) as Body;
    const customerId = String(body.customer_id ?? '').trim();
    const ownerName = String(me.full_name ?? '').trim();
    const canSeeAll = true; // 12.2026: account'lar tüm müşterilerde forecast yazar (portföy kısıtı kalktı)

    if (!customerId) return NextResponse.json({ message: 'Müşteri seçimi zorunlu.' }, { status: 400 });

    const items = normalizeItems(body).map((item, index) => ({
      index: index + 1,
      productId: String(item.product_id ?? '').trim(),
      quantity: toPositiveInt(item.quantity, 0),
      forecastYear: toPositiveInt(item.forecast_year, 0),
      forecastMonth: toPositiveInt(item.forecast_month, 0),
      salesChannel: String(item.sales_channel ?? '').trim(),
      probability: toPositiveInt(item.probability, 0),
      note: String(item.note ?? '').trim() || null,
      raw: item,
      pricing: null as ForecastPricing | null,
    }));

    if (!items.length) return NextResponse.json({ message: 'En az bir forecast satırı girilmeli.' }, { status: 400 });
    if (items.length > 50) return NextResponse.json({ message: 'Tek kayıtta en fazla 50 forecast satırı eklenebilir.' }, { status: 400 });

    const params = await getForecastParameterOptions();
    const allowedChannels = new Set(params.channels.map((item) => item.value));
    const allowedProbabilities = new Set(params.probabilities.map((item) => Number(item.value)));

    for (const item of items) {
      if (!item.productId) return NextResponse.json({ message: `${item.index}. satırda ürün seçimi zorunlu.` }, { status: 400 });
      if (!item.quantity) return NextResponse.json({ message: `${item.index}. satırda adet pozitif bir sayı olmalı.` }, { status: 400 });
      if (!validYear(item.forecastYear)) return NextResponse.json({ message: `${item.index}. satırda forecast yılı geçersiz.` }, { status: 400 });
      if (!FORECAST_MONTHS.some((month) => month.value === item.forecastMonth)) return NextResponse.json({ message: `${item.index}. satırda forecast ayı geçersiz.` }, { status: 400 });
      if (!allowedChannels.has(item.salesChannel)) return NextResponse.json({ message: `${item.index}. satırda satış kanalı geçersiz.` }, { status: 400 });
      if (!allowedProbabilities.has(item.probability)) return NextResponse.json({ message: `${item.index}. satırda gerçekleşme oranı geçersiz.` }, { status: 400 });
    }

    const customerCheck = await db.query(
      `select id::text, musteri, sorumlu, owner_user_id::text from public.musteriler where id = $1::uuid limit 1`,
      [customerId],
    );
    const customer = customerCheck.rows[0];
    if (!customer) return NextResponse.json({ message: 'Müşteri bulunamadı.' }, { status: 404 });
    if (!canSeeAll && String(customer.owner_user_id ?? '') !== me.id) {
      return NextResponse.json({ message: 'Bu müşteri sizin portföyünüzde değil veya bulunamadı.' }, { status: 403 });
    }
    const forecastOwnerName = String(customer.sorumlu ?? '').trim() || ownerName || String(me.email ?? '').trim();
    const actorName = ownerName || String(me.email ?? '').trim();

    const admin = createPgAdminClient();
    const { products } = await getQuoteCatalog(admin);
    const productMap = new Map<string, any>();
    for (const product of products) {
      productMap.set(String(product.id), product);
      productMap.set(String(product.code), product);
    }

    for (const item of items) {
      if (!productMap.has(item.productId)) return NextResponse.json({ message: `${item.index}. satırda ürün bulunamadı.` }, { status: 400 });
      const pricing = parseForecastPricing(item.raw, productMap.get(item.productId));
      if (!pricing.ok) return NextResponse.json({ message: `${item.index}. satırda ${pricing.message}` }, { status: 400 });
      item.pricing = pricing.value;
    }

    const client = await db.connect();
    try {
      await client.query('begin');
      const inserted: any[] = [];
      for (const item of items) {
        const product = productMap.get(item.productId);
        const result = await client.query(
          `
            insert into public.crm_forecasts (
              customer_id, product_id, product_code_snapshot, product_name_snapshot, quantity,
              forecast_year, forecast_month, sales_channel, probability,
              owner_name, owner_email, owner_user_id, note, created_by_email, created_by_name, updated_by_email, updated_by_name,
              sale_type, unit_price, rental_monthly_price, include_in_retail_plan
            )
            values ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $11, $14, $11, $14, $15, $16, $17, $18)
            returning id::text, customer_id::text, product_id, product_code_snapshot, product_name_snapshot, quantity,
                      forecast_year, forecast_month, sales_channel, probability, owner_name, owner_email, owner_user_id, note,
                      sale_type, unit_price::float8 as unit_price, rental_monthly_price::float8 as rental_monthly_price, include_in_retail_plan,
                      created_at::text, updated_at::text
          `,
          [
            customerId,
            String(product.id),
            product.code,
            product.name,
            item.quantity,
            item.forecastYear,
            item.forecastMonth,
            item.salesChannel,
            item.probability,
            forecastOwnerName,
            me.email,
            customer.owner_user_id,
            item.note,
            actorName,
            item.pricing?.saleType ?? 'sale',
            item.pricing?.unitPrice ?? null,
            item.pricing?.rentalMonthlyPrice ?? null,
            item.pricing?.includeInRetailPlan ?? true,
          ],
        );
        inserted.push(result.rows[0]);
      }
      await client.query('commit');
      return NextResponse.json({ ok: true, count: inserted.length, rows: inserted, row: inserted[0] ?? null });
    } catch (error) {
      await client.query('rollback').catch(() => undefined);
      if (isMissingForecastRelation(error)) return NextResponse.json({ message: 'forecast_module_not_setup' }, { status: 400 });
      throw error;
    } finally {
      client.release();
    }
  } catch (error: any) {
    return routeErrorResponse(error, 'Forecast kaydedilemedi.');
  }
}
