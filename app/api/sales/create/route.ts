export const dynamic = 'force-dynamic';
export const revalidate = 0;

import { NextResponse } from 'next/server';
import { applySalePosKindToFirm } from '@/lib/pos-teblig-server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requirePermissionOrThrow, userHasPermission } from '@/lib/authz';
import { tryRecordAuditEvent } from '@/lib/audit';
import { apiErrorResponse, parseJsonBody } from '@/lib/http/api-error';
import { db } from '@/lib/db';
import { createDirectSale, saleAmountWarnings } from '@/lib/quotes/sales-service';

// DOĞRUDAN SATIŞ (teklifsiz) — Sinan/Furkan, 10.09; migration 027.
// "Tekliften satış girilebilir ve direkt satışta eklenebilir olsun."
//   * Yetki `sale.create` (account_manager, admin, super_admin).
//   * SAHİPLİK (Sinan, 10.09): satışçı yalnız KENDİ portföyündeki firmaya satış yazabilir; admin ve
//     super_admin kısıtsız. Yönetici işareti `quote.update.any` — `customer.read.any`/`quote.read.any`
//     satış ekibinde de var (hepsi tüm firmaları GÖRÜR), o yüzden sahiplik ölçütü olarak kullanılamaz.
//   * Tutar teklif motorundan (katalog kademesi + kiralama tarifesi); "anlaşma fiyatı" ezer.
//   * Ciro tanımı değişmez: aktif satışların toplamı (Canlı Ekran, Teklif Raporları).

const lineSchema = z.object({
  product_id: z.string().uuid('Ürün seçilmeli.'),
  quantity: z.number('Adet sayı olmalı.').int('Adet tam sayı olmalı.').min(1, 'Adet en az 1 olmalı.').max(100000, 'Adet en fazla 100.000 olabilir.'),
  sale_type: z.enum(['sale', 'rental'], 'Satış tipi geçersiz.').optional(),
  manual_unit_price: z.number('Özel birim fiyat sayı olmalı.').positive('Özel birim fiyat sıfırdan büyük olmalıdır.').nullish(),
  rental_start_date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Kiralama başlangıç tarihi geçersiz.').nullish(),
  rental_end_date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Kiralama bitiş tarihi geçersiz.').nullish(),
}).refine((line) => line.sale_type !== 'rental' || line.manual_unit_price == null, {
  message: 'Özel birim satış fiyatı kiralama satırında kullanılamaz.', path: ['manual_unit_price'],
}).refine((line) => !line.rental_start_date || !line.rental_end_date || line.rental_end_date >= line.rental_start_date, {
  message: 'Kiralama bitiş tarihi başlangıçtan önce olamaz.', path: ['rental_end_date'],
});

const createSchema = z.object({
  customer_id: z.string().uuid('Müşteri seçilmeli.'),
  sale_date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Satış tarihi geçersiz.'),
  sales_channel: z.string().trim().max(80, 'Satış kanalı en fazla 80 karakter olabilir.').nullish(),
  note: z.string().trim().max(1000, 'Not en fazla 1000 karakter olabilir.').nullish(),
  agreed_amount: z.number('Anlaşma tutarı sayı olmalı.').min(0, 'Anlaşma tutarı negatif olamaz.').nullish(),
  lines: z.array(lineSchema).min(1, 'En az bir ürün satırı girilmeli.').max(50, 'En fazla 50 ürün satırı girilebilir.'),
  // Sözleşme / faturalama (054) — hepsi opsiyonel; boş fatura başlangıcı raporda satış tarihine düşer.
  billing_start_date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fatura başlangıç tarihi geçersiz.').nullish().or(z.literal('')),
  contract_no: z.string().trim().max(80, 'Sözleşme no en fazla 80 karakter olabilir.').nullish(),
  contract_ended_on: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Sözleşme bitiş tarihi geçersiz.').nullish().or(z.literal('')),
  pos_kind: z.enum(['eft_pos', 'vuk507']).nullish().or(z.literal('')),
  gmu_unit_price: z.number().min(0, 'GMU ücreti geçersiz.').nullish(),
  gmu_currency: z.enum(['USD', 'TRY', 'EUR']).nullish().or(z.literal('')),
  gmu_start_date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'GMU başlangıç tarihi geçersiz.').nullish().or(z.literal('')),
  gmu_term_years: z.number().int().min(1, 'GMU süresi 1-10 yıl olmalı.').max(10, 'GMU süresi 1-10 yıl olmalı.').nullish(),
  contract_months: z.number().int().min(1, 'Sözleşme süresi 1-240 ay arasında olmalı.').max(240, 'Sözleşme süresi 1-240 ay arasında olmalı.').nullish(),
  // Konsinyeden satışa: satış oluşunca bu cihazlar 'sold' olur (yalnız aynı müşteri + hâlâ müşteride olanlar).
  consignment_ids: z.array(z.guid('Konsinye kaydı geçersiz.')).max(500, 'En fazla 500 konsinye cihaz çevrilebilir.').nullish(),
});

export async function POST(request: Request) {
  try {
    const me = await requirePermissionOrThrow('sale.create');
    const input = await parseJsonBody(request, createSchema);

    const { rows } = await db.query<{ id: string; musteri: string; owner_user_id: string | null }>(
      `select id::text as id, musteri, owner_user_id::text as owner_user_id from public.musteriler where id = $1 limit 1`,
      [input.customer_id],
    );
    const customer = rows[0];
    if (!customer) return NextResponse.json({ message: 'Müşteri bulunamadı.' }, { status: 404 });
    // Portföy kısıtı kaldırıldı (12.2026): account'lar tüm müşterilere satış girebilir.

    // Konsinyeden satışa: satış açılmadan ÖNCE cihazlar doğrulanır (aynı müşteri, hâlâ müşteride);
    // biri bile uymazsa satış hiç oluşmaz — yarım iş kalmaz.
    const consignmentIds = [...new Set(input.consignment_ids ?? [])];
    if (consignmentIds.length) {
      const check = await db.query<{ n: string }>(
        `select count(*)::text as n from public.crm_consignments where id = any($1::uuid[]) and customer_id = $2 and status = 'active'`,
        [consignmentIds, input.customer_id],
      );
      if (Number(check.rows[0]?.n ?? 0) !== consignmentIds.length) {
        return NextResponse.json({ message: 'Konsinye cihazlardan bazıları artık bu müşteride değil ya da zaten kapatılmış; sayfayı yenileyip tekrar deneyin.' }, { status: 409 });
      }
    }

    // Anlaşma fiyatı yalnız quote.price.override ile (13.10.2026).
    if ((input.agreed_amount != null || input.lines.some((line) => line.manual_unit_price != null)) && !userHasPermission(me, 'quote.price.override')) {
      return NextResponse.json({ message: 'Anlaşma fiyatı girme yetkiniz yok; tutar katalogdan hesaplanır.' }, { status: 403 });
    }

    const result = await createDirectSale(
      { id: me.id, name: String(me.full_name ?? me.email ?? '').trim() || 'Bilinmiyor', email: me.email },
      {
        customerId: input.customer_id,
        saleDate: input.sale_date,
        salesChannel: input.sales_channel ?? null,
        note: input.note ?? null,
        agreedAmount: input.agreed_amount ?? null,
        lines: input.lines.map((line) => ({
          product_id: line.product_id,
          quantity: line.quantity,
          manual_unit_price: line.manual_unit_price ?? null,
          sale_type: line.sale_type ?? 'sale',
          rental_start_date: line.rental_start_date ?? null,
          rental_end_date: line.rental_end_date ?? null,
        })),
      },
      { allowManualPrice: userHasPermission(me, 'quote.price.override') },
    );

    const contract = {
      billing_start_date: input.billing_start_date || null,
      contract_no: input.contract_no?.trim() || null,
      contract_months: input.contract_months ?? null,
      contract_ended_on: input.contract_ended_on || null,
    };
    const posKind = input.pos_kind || null;
    const gmuPrice = posKind === 'vuk507' ? (input.gmu_unit_price ?? null) : null;
    const gmuCurrency = gmuPrice != null ? (input.gmu_currency || 'USD') : null;
    const gmuStart = posKind === 'vuk507' ? (input.gmu_start_date || null) : null;
    const gmuTerm = posKind === 'vuk507' ? (input.gmu_term_years ?? null) : null;
    if (result.id && (contract.billing_start_date || contract.contract_no || contract.contract_months || contract.contract_ended_on || posKind)) {
      await db.query(
        `update public.crm_sales set billing_start_date = $2::date, contract_no = $3, contract_months = $4, contract_ended_on = $5::date,
                pos_kind = $6, gmu_unit_price = $7, gmu_currency = $8, gmu_start_date = $9::date, gmu_term_years = $10 where id = $1`,
        [result.id, contract.billing_start_date, contract.contract_no, contract.contract_months, contract.contract_ended_on, posKind, gmuPrice, gmuCurrency, gmuStart, gmuTerm],
      );
      if (posKind) await applySalePosKindToFirm(result.id);
    }

    let consignmentsSold = 0;
    if (result.id && consignmentIds.length) {
      const sold = await db.query(
        `update public.crm_consignments set status = 'sold', closed_date = $3::date, sale_id = $4::uuid
          where id = any($1::uuid[]) and customer_id = $2 and status = 'active'`,
        [consignmentIds, input.customer_id, input.sale_date, result.id],
      );
      consignmentsSold = sold.rowCount ?? 0;
    }

    await tryRecordAuditEvent({
      actorId: me.id, actorEmail: me.email, action: 'sale.created_direct', resourceType: 'sale', resourceId: result.id,
      after: { customer: customer.musteri, sale_date: input.sale_date, amount: result.amount, device_count: result.deviceCount, sales_channel: input.sales_channel ?? null, source: input.consignment_ids?.length ? 'consignment' : 'direct', consignment_ids: input.consignment_ids ?? null, consignments_sold: consignmentsSold, ...contract },
    });

    revalidatePath('/crm/sales');
    // Tutar tutarlılık uyarısı (engellemez) — 045.
    const amountWarnings = result.id ? await saleAmountWarnings(result.id, result.amount, result.deviceCount) : [];
    return NextResponse.json({ ok: true, ...result, consignments_sold: consignmentsSold, amount_warnings: amountWarnings }, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error, 'Satış kaydı oluşturulamadı.');
  }
}
