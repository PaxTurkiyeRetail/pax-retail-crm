import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireCrmAccessOrThrow, requirePermissionOrThrow } from '@/lib/authz';
import { userHasPermission } from '@/lib/permissions';
import { apiErrorResponse, parseJsonBody } from '@/lib/http/api-error';
import { createItem, loadCustomerList } from '@/lib/reports/customer-list';
import { CUSTOMER_LIST_CATEGORY_KEYS, FIRM_NAME_MAX, type CustomerListPayload } from '@/lib/reports/customer-list-shared';

// Müşteri Listesi (H/F/L/K) — Operasyon › Müşteri Listesi (10.09'da Raporlar'dan taşındı).
//   GET  : herkes (customer.read — Müşteriler ekranıyla aynı kapı)
//   POST : yeni firma; yalnız customer.assignment_list.manage (admin, super_admin)
// Ekran görünmese de API yetkiyi kendisi doğrular (kılavuz: "görünmeyen menü güvenlik sayılmaz").

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const categorySchema = z.enum(CUSTOMER_LIST_CATEGORY_KEYS as [string, ...string[]], 'Geçersiz kategori.');

const createSchema = z.object({
  category: categorySchema,
  ownerUserId: z.string().uuid('Geçersiz kişi seçimi.').nullish(),
  owner: z.string().trim().min(1, 'Kişi adı boş olamaz.').max(120, 'Kişi adı en fazla 120 karakter olabilir.').nullish(),
  firma: z.string().trim().min(1, 'Firma adı boş olamaz.').max(FIRM_NAME_MAX, `Firma adı en fazla ${FIRM_NAME_MAX} karakter olabilir.`),
  note: z.string().trim().max(500, 'Not en fazla 500 karakter olabilir.').nullish(),
}).refine((value) => Boolean(value.ownerUserId || value.owner), 'Kişi seçilmeli.');

export async function GET() {
  try {
    const me = await requireCrmAccessOrThrow();
    const { items, owners } = await loadCustomerList();
    const payload: CustomerListPayload = {
      generatedAt: new Date().toISOString(),
      items,
      owners,
      canManage: userHasPermission(me, 'customer.assignment_list.manage'),
    };
    return NextResponse.json(payload, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return apiErrorResponse(error, 'Müşteri listesi yüklenemedi.');
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requirePermissionOrThrow('customer.assignment_list.manage');
    const input = await parseJsonBody(request, createSchema);
    const item = await createItem(actor, {
      category: input.category as (typeof CUSTOMER_LIST_CATEGORY_KEYS)[number],
      ownerUserId: input.ownerUserId ?? null,
      owner: input.owner ?? null,
      firma: input.firma,
      note: input.note ?? null,
    });
    return NextResponse.json({ item }, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error, 'Firma eklenemedi.');
  }
}
