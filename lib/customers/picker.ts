import 'server-only';
import type { PgClient } from '@/lib/pg/client';
import { ApiError } from '@/lib/http/api-error';
import { isReportOnlyCustomer } from '@/lib/report-only-customers';

// Seçim pencerelerindeki müşteri listesi için tek sorgu (Satış, Teklif, Hizmet Faturası, Konsinye).
// - Kim neyi görür kararı ÇAĞIRANDA kalır (ownerUserId: null = tümü); her ekranın yetki kuralı farklı.
// - Kolonlar çağırana göre; rapor-dışı (report-only) ayıklaması seçilen kolonlarla yapılır (önceki davranış).
// - Üst sınır tek yerde ve geniş: liste sessizce kesilmesin (canlı ~770 müşteri).
export const CUSTOMER_PICKER_LIMIT = 10000;

export async function listPickerCustomers(
  admin: PgClient,
  options: { columns: string; ownerUserId?: string | null },
): Promise<any[]> {
  let query = admin.from('musteriler').select(options.columns).order('musteri', { ascending: true }).limit(CUSTOMER_PICKER_LIMIT);
  if (options.ownerUserId) query = query.eq('owner_user_id', options.ownerUserId);
  const { data, error } = await query;
  if (error) throw new ApiError('CUSTOMER_LIST_FAILED', error.message, 500);
  return (data ?? []).filter((row: any) => !isReportOnlyCustomer(row));
}
