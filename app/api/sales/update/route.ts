export const dynamic = 'force-dynamic';
export const revalidate = 0;

import { NextResponse } from 'next/server';
import { routeErrorResponse } from '@/lib/quotes/route-error';
import { applySalePosKindToFirm } from '@/lib/pos-teblig-server';
import { revalidatePath } from 'next/cache';
import { requirePermissionOrThrow, userHasPermission } from '@/lib/authz';
import { tryRecordAuditEvent } from '@/lib/audit';
import { createPgAdminClient } from '@/lib/pg/admin';
import { repriceFromCatalog, rescaleSaleItems, saleAmountWarnings, sumSaleItems } from '@/lib/quotes/sales-service';
import { isRentalOpsStatus } from '@/lib/sales/rental-ops';
import { parseContractFields } from '@/lib/sales/contract';
import { db } from '@/lib/db';
import { OWNER_ORDER } from '@/lib/reports/live-board-shared';

/** Kullanıcı karşılığı olmayan sabit satış sahipleri (Canlı Ekran sırasıyla aynı liste). */
const FIXED_OWNERS = OWNER_ORDER;

type Body = {
  sale_id?: string;
  device_count?: number;
  /** Anlaşma fiyatı: doluysa katalog hesabı ezilir (price_source='manual'). */
  manual_amount?: number | null;
  sale_date?: string | null;
  note?: string | null;
  /** Kiralama dönemi (08.09): satış kaydında düzenlenebilir; tutar = donanım + aylık kira × ay. */
  rental_start_date?: string | null;
  rental_end_date?: string | null;
  /** Satış kanalı (027): Banka · Direkt Satış · İş Ortağı · Kanal — Forecast'in listesiyle aynı kaynak. */
  sales_channel?: string | null;
  /** Satışçı (Sinan, 10.09): satış kaydının sahibi ekrandan değiştirilebilir. */
  owner_name?: string | null;
  /** Kiralama operasyon takibi (045): yalnız kiralama içeren satışta; gönderilmezse dokunulmaz. */
  rental_ops_status?: string | null;
  rental_ops_note?: string | null;
  /** Sözleşme / faturalama (054): gönderilmezse dokunulmaz. */
  billing_start_date?: string | null;
  contract_no?: string | null;
  contract_months?: number | string | null;
  contract_ended_on?: string | null;
};

const isoDate = (value: unknown) => {
  const raw = String(value ?? '').trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : null;
};

// SATIŞ DÜZENLEME. Teklife DOKUNULMAZ (Sinan, 07.09: "satış düzenlenebilir olsun,
// cihaz adedi güncellenebilir olsun, ama teklif değişmesin").
export async function POST(request: Request) {
  try {
    const me = await requirePermissionOrThrow('quote.read');
    const body = (await request.json().catch(() => ({}))) as Body;
    const saleId = String(body.sale_id ?? '').trim();
    if (!saleId) return NextResponse.json({ message: 'Satış kaydı seçilmeli.' }, { status: 400 });

    const admin = createPgAdminClient();
    const { data: sale, error: readError } = await admin
      .from('crm_sales')
      .select('id,quote_id,owner_user_id,owner_name,device_count,amount,price_source,status,sale_date,note,sale_type,rental_start_date,rental_end_date,rental_monthly_amount,hardware_amount,sales_channel,source,billing_start_date,contract_no,contract_months,contract_ended_on,pos_kind,gmu_unit_price,gmu_currency,gmu_start_date,gmu_term_years')
      .eq('id', saleId)
      .maybeSingle();
    if (readError) { console.error('sales_update_read_error', readError); return NextResponse.json({ message: 'Satış kaydı okunamadı.' }, { status: 500 }); }
    if (!sale) return NextResponse.json({ message: 'Satış kaydı bulunamadı.' }, { status: 404 });
    if ((sale as any).status === 'cancelled') return NextResponse.json({ message: 'İptal edilmiş satış düzenlenemez.' }, { status: 409 });
    // Satış kaydını düzenleme (Sinan, 10.09: "düzenleden herkes değiştirebiliyor olsun, sakıncası yok"):
    // sahiplik aranmaz — satış ekibinden biri (quote.update.own) her satışı düzenleyebilir. Sebep:
    // içe aktarılan geçmiş satışlar 'Havuz Account' üstünde duruyor, doğru satışçıya ancak böyle taşınır.
    // Her değişiklik crm_audit_events'e düşer (kim değiştirdi görünür).
    if (!userHasPermission(me, 'quote.update.own') && !userHasPermission(me, 'quote.update.any')) {
      return NextResponse.json({ message: 'Satış düzenleme yetkiniz yok.' }, { status: 403 });
    }

    const deviceCount = body.device_count == null ? Number((sale as any).device_count ?? 0) : Math.max(0, Math.floor(Number(body.device_count)));
    if (!Number.isFinite(deviceCount)) return NextResponse.json({ message: 'Cihaz adedi geçersiz.' }, { status: 400 });

    const manualAmountRaw = body.manual_amount == null || String(body.manual_amount) === '' ? null : Number(body.manual_amount);
    if (manualAmountRaw != null && (!Number.isFinite(manualAmountRaw) || manualAmountRaw < 0)) {
      return NextResponse.json({ message: 'Anlaşma fiyatı geçersiz.' }, { status: 400 });
    }

    // Anlaşma fiyatı yalnız quote.price.override ile (13.10.2026). Yetkisiz kullanıcı mevcut anlaşma fiyatını değiştirmeden kaydedebilir (form mevcut değeri geri gönderir).
    if (manualAmountRaw != null && !userHasPermission(me, 'quote.price.override')) {
      const unchanged = (sale as any).price_source === 'manual' && Math.abs(Number((sale as any).amount ?? 0) - manualAmountRaw) < 0.005;
      if (!unchanged) return NextResponse.json({ message: 'Anlaşma fiyatı girme yetkiniz yok.' }, { status: 403 });
    }

    // Kiralama dönemi: gönderilmediyse mevcut değer, gönderildiyse doğrulanır.
    const hasRental = String((sale as any).sale_type ?? 'sale') !== 'sale';
    const rentalStart = Object.prototype.hasOwnProperty.call(body, 'rental_start_date') ? isoDate(body.rental_start_date) : ((sale as any).rental_start_date ?? null);
    const rentalEnd = Object.prototype.hasOwnProperty.call(body, 'rental_end_date') ? isoDate(body.rental_end_date) : ((sale as any).rental_end_date ?? null);
    // Dönem satış ekranında düzenlenmiyor (Sinan, 08.09: "satıştaki kiralamada tarihe gerek yok");
    // gönderilirse doğrulanır, gönderilmezse teklif satırlarındaki tarihlerle hesaplanır.
    if (hasRental && rentalStart && rentalEnd && rentalEnd <= rentalStart) {
      return NextResponse.json({ message: 'Kiralama bitiş tarihi başlangıçtan sonra olmalı.' }, { status: 400 });
    }
    const rentalPeriod = hasRental && rentalStart && rentalEnd ? { start: rentalStart, end: rentalEnd } : null;

    // Tutar: anlaşma fiyatı varsa o, yoksa katalog kademesinden (+ kira × ay) yeniden hesap.
    let amount = manualAmountRaw;
    let priceSource: 'catalog' | 'manual' = 'manual';
    let pricedFully = true;
    let noLines = false;
    let hardwareAmount = Number((sale as any).hardware_amount ?? 0);
    let rentalMonthlyAmount = Number((sale as any).rental_monthly_amount ?? 0);
    // Doğrudan (teklifsiz) satışta yeniden fiyatlanacak teklif satırı yok (027): tutar korunur,
    // değiştirmek isteyen "anlaşma fiyatı" girer.
    const quoteId = String((sale as any).quote_id ?? '').trim();
    const repriced = quoteId
      ? await repriceFromCatalog(quoteId, deviceCount, rentalPeriod)
      : { amount: 0, hardwareAmount: Number((sale as any).hardware_amount ?? 0), rentalMonthlyAmount: Number((sale as any).rental_monthly_amount ?? 0), rentalMonths: 0, priced: true, hasLines: false };
    if (repriced.hasLines) {
      hardwareAmount = repriced.hardwareAmount;
      rentalMonthlyAmount = repriced.rentalMonthlyAmount;
    }
    // DOĞRUDAN SATIŞ + FATURA SATIRI (030): teklif yok ama satışın kendi kalemleri var.
    // Cihaz adedi değişince kalemler orantılı ölçeklenir ve tutar kalemlerden yeniden toplanır —
    // böylece başlıktaki tutar ile alttaki kalemler çelişmez (Çağdaş Bey, 11.09: "altta kalemler olmalı").
    // Anlaşma fiyatı girilmişse (manual) tutara dokunulmaz; kalemler yine de ölçeklenir.
    let directItemsTotal: number | null = null;
    if (!quoteId && body.device_count != null && deviceCount !== Number((sale as any).device_count ?? 0)) {
      const scaled = await rescaleSaleItems(saleId, deviceCount).catch(() => false);
      if (scaled) directItemsTotal = await sumSaleItems(saleId).catch(() => null);
    }

    if (amount == null) {
      pricedFully = repriced.priced;
      priceSource = (sale as any).price_source === 'manual' ? 'manual' : 'catalog';
      if (repriced.hasLines) {
        amount = repriced.amount;
        priceSource = 'catalog';
      } else if (directItemsTotal != null && (sale as any).price_source !== 'manual') {
        amount = directItemsTotal;
        hardwareAmount = directItemsTotal;
        priceSource = 'catalog';
      } else {
        // Kalemi olmayan teklif / elle fiyatlanmış satış: cihaz adedi güncellenir, tutar korunur.
        amount = Number((sale as any).amount ?? 0);
        noLines = true;
      }
    }

    // Satışçı: verilirse aktif kullanıcı listesinden çözülür; kullanıcı olmayan sabit sahipler
    // (Havuz Account, İş Ortakları, Yemek Kartları) ad olarak yazılır, owner_user_id boş kalır.
    let ownerName: string | undefined;
    let ownerUserId: string | null | undefined;
    if (body.owner_name !== undefined) {
      const requested = String(body.owner_name ?? '').trim();
      if (!requested) return NextResponse.json({ message: 'Satışçı boş bırakılamaz.' }, { status: 400 });
      const { rows: ownerRows } = await db.query<{ id: string; name: string }>(
        `select u.id::text as id, coalesce(nullif(trim(u.full_name), ''), u.email) as name
         from public.allowed_users u
         where u.is_active = true and lower(coalesce(nullif(trim(u.full_name), ''), u.email)) = lower($1)
         limit 1`,
        [requested],
      );
      if (ownerRows[0]) { ownerName = ownerRows[0].name; ownerUserId = ownerRows[0].id; }
      else if (FIXED_OWNERS.some((name) => name.toLocaleLowerCase('tr') === requested.toLocaleLowerCase('tr'))) {
        ownerName = requested; ownerUserId = null;
      } else {
        return NextResponse.json({ message: 'Seçilen satışçı bulunamadı.' }, { status: 400 });
      }
    }

    // Kiralama operasyon durumu + notu (045). Sözleşme düzeyi: satış kaydının kendisinde tutulur.
    const sendsOps = Object.prototype.hasOwnProperty.call(body, 'rental_ops_status') || Object.prototype.hasOwnProperty.call(body, 'rental_ops_note');
    let opsPayload: Record<string, unknown> = {};
    if (sendsOps) {
      if (!hasRental) return NextResponse.json({ message: 'Kiralama durumu yalnız kiralama içeren satışta girilir.' }, { status: 400 });
      const opsStatus = String(body.rental_ops_status ?? '').trim() || null;
      if (opsStatus && !isRentalOpsStatus(opsStatus)) return NextResponse.json({ message: 'Kiralama durumu geçersiz.' }, { status: 400 });
      const opsNote = String(body.rental_ops_note ?? '').trim().slice(0, 1000) || null;
      opsPayload = {
        rental_ops_status: opsStatus,
        rental_ops_note: opsNote,
        rental_ops_updated_at: new Date().toISOString(),
        rental_ops_updated_by: String(me.full_name ?? me.email ?? '').trim() || null,
      };
    }

    const contract = parseContractFields(body as Record<string, unknown>, {
      billing_start_date: (sale as any).billing_start_date ?? null,
      contract_no: (sale as any).contract_no ?? null,
      contract_months: (sale as any).contract_months ?? null,
      contract_ended_on: (sale as any).contract_ended_on ?? null,
      pos_kind: (sale as any).pos_kind ?? null,
      gmu_unit_price: (sale as any).gmu_unit_price == null ? null : Number((sale as any).gmu_unit_price),
      gmu_currency: (sale as any).gmu_currency ?? null,
      gmu_start_date: (sale as any).gmu_start_date ? String((sale as any).gmu_start_date).slice(0, 10) : null,
      gmu_term_years: (sale as any).gmu_term_years ?? null,
    });
    if ('error' in contract) return NextResponse.json({ message: contract.error }, { status: 400 });

    const payload = {
      ...opsPayload,
      ...contract.value,
      device_count: deviceCount,
      amount,
      price_source: priceSource,
      hardware_amount: hardwareAmount,
      rental_monthly_amount: rentalMonthlyAmount,
      rental_start_date: hasRental ? rentalStart : ((sale as any).rental_start_date ?? null),
      rental_end_date: hasRental ? rentalEnd : ((sale as any).rental_end_date ?? null),
      sale_date: String(body.sale_date ?? '').trim() || (sale as any).sale_date,
      note: body.note == null ? (sale as any).note : (String(body.note).trim() || null),
      sales_channel: body.sales_channel === undefined ? (sale as any).sales_channel : (String(body.sales_channel ?? '').trim() || null),
      ...(ownerName === undefined ? {} : { owner_name: ownerName, owner_user_id: ownerUserId }),
      updated_by: String(me.full_name ?? me.email ?? '').trim() || null,
      updated_at: new Date().toISOString(),
    };

    const { error } = await admin.from('crm_sales').update(payload).eq('id', saleId);
    if (error) { console.error('sales_update_error', error); return NextResponse.json({ message: 'Satış kaydı güncellenemedi.' }, { status: 500 }); }
    if ((payload as any).pos_kind) await applySalePosKindToFirm(saleId);
    // Teklife bağlı satışta kalem adetleri teklifin ölçeklenmesiyle aynı oranda güncellenir (030).
    if (quoteId && body.device_count != null && deviceCount !== Number((sale as any).device_count ?? 0)) {
      await rescaleSaleItems(saleId, deviceCount).catch(() => undefined);
    }

    await tryRecordAuditEvent({
      actorId: me.id, actorEmail: me.email, action: 'sale.updated', resourceType: 'sale', resourceId: saleId,
      before: { device_count: (sale as any).device_count, amount: (sale as any).amount, price_source: (sale as any).price_source, rental_start_date: (sale as any).rental_start_date, rental_end_date: (sale as any).rental_end_date, owner_name: (sale as any).owner_name, sales_channel: (sale as any).sales_channel, billing_start_date: (sale as any).billing_start_date, contract_no: (sale as any).contract_no, contract_months: (sale as any).contract_months, contract_ended_on: (sale as any).contract_ended_on },
      after: payload,
    });

    revalidatePath('/crm/sales');
    // Tutar tutarlılık uyarısı (engellemez): birim × adet ↔ toplam, cihaz başı ortalama.
    const amountWarnings = await saleAmountWarnings(saleId, Number(amount ?? 0), deviceCount);
    return NextResponse.json({
      ok: true,
      amount,
      amount_warnings: amountWarnings,
      price_source: priceSource,
      rental_months: repriced.rentalMonths,
      warning: noLines
        ? (quoteId
          ? 'Teklifte ürün kalemi yok; cihaz adedi güncellendi ama tutar değişmedi. Doğru tutar için "anlaşma fiyatı" girin.'
          : 'Doğrudan satışta yeniden fiyatlanacak teklif satırı yok; tutarı değiştirmek için "anlaşma fiyatı" girin.')
        : pricedFully ? null : 'Bazı satırlar için katalog kademesi bulunamadı; o satırlar teklifteki birim fiyatla hesaplandı.',
    });
  } catch (e: any) {
    return routeErrorResponse(e, 'Satış kaydı güncellenemedi.');
  }
}
