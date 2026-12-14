import { NextResponse } from 'next/server';
import { routeErrorResponse } from '@/lib/quotes/route-error';
import { requirePermissionOrThrow } from '@/lib/authz';
import { createPgAdminClient } from '@/lib/pg/admin';
import { getQuoteCatalog } from '@/lib/quotes/service';
import { normalizeUsageType } from '@/lib/quotes/catalog';
import { buildForecastYears, FORECAST_MONTHS, getForecastParameterOptions } from '@/lib/forecast';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET() {
  try {
    await requirePermissionOrThrow('forecast.read');
    const admin = createPgAdminClient();
    const [{ products, source }, params] = await Promise.all([
      getQuoteCatalog(admin),
      getForecastParameterOptions(),
    ]);

    return NextResponse.json({
      products: products.map((product) => ({
        id: product.id,
        code: product.code,
        name: product.name,
        category: product.category,
        product_type: product.product_type,
        /** Katalog kira tarifesi (045): forecast kiralama satırında varsayılan aylık kira. */
        rental_monthly_price: product.rental_monthly_price ?? null,
        is_recurring: Boolean(product.is_recurring),
        usage_type: normalizeUsageType(product.usage_type),
      })),
      catalogSource: source,
      salesChannels: params.channels,
      probabilities: params.probabilities,
      months: FORECAST_MONTHS,
      years: buildForecastYears(),
    });
  } catch (error: any) {
    return routeErrorResponse(error, 'Forecast seçenekleri alınamadı.');
  }
}
