import { NextResponse } from 'next/server';
import { routeErrorResponse } from '@/lib/quotes/route-error';
import { requirePermissionOrThrow, userHasPermission } from '@/lib/authz';
import { createPgAdminClient } from '@/lib/pg/admin';
import { getQuoteCatalog } from '@/lib/quotes/service';
import { listPickerCustomers } from '@/lib/customers/picker';
import { getParameterOptionsByGroups } from '@/lib/system-parameters';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET() {
  try {
    const me = await requirePermissionOrThrow('quote.read');
    const admin = createPgAdminClient();
    const [{ products, rules, source }, customers, parameterOptions] = await Promise.all([
      getQuoteCatalog(admin),
      listPickerCustomers(admin, {
        columns: 'id,musteri,sektor,sorumlu,entegrasyon_tipi',
        ownerUserId: userHasPermission(me, 'customer.read.any') ? null : me.id,
      }),
      getParameterOptionsByGroups(['quote_probability', 'quote_loss_reason', 'forecast_sales_channel']),
    ]);

    return NextResponse.json({
      products,
      rules,
      // Teklif satırında özel birim fiyat girebilir mi (quote.price.override, 13.10.2026).
      canOverridePrice: userHasPermission(me, 'quote.price.override'),
      probabilities: (parameterOptions.quote_probability ?? []).map((item) => Number(item.value)).filter(Number.isFinite),
      // Kayıp nedenleri (Liste Yönetimleri → Teklif); kapatma penceresinde zorunlu seçim.
      lossReasons: (parameterOptions.quote_loss_reason ?? []).map((item) => ({ key: String(item.value), label: String(item.label) })),
      salesChannels: (parameterOptions.forecast_sales_channel ?? []).map((item) => ({ value: String(item.value), label: String(item.label) })),
      customers,
      catalogSource: source,
    });
  } catch (e: any) {
    return routeErrorResponse(e, 'Teklif seçenekleri alınamadı.');
  }
}
