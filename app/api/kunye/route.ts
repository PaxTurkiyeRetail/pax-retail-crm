import { NextResponse } from 'next/server';
import { assertActiveParameterValue, getKunyeOptions } from '@/lib/system-parameters';
import { revalidatePath } from 'next/cache';
import { requireCrmAccessOrThrow } from '@/lib/authz';
import { createPgAdminClient } from '@/lib/pg/admin';
import { getKunyeStatus, mapKunyeDbToUi, mapKunyeUiToDb, normalizeKunyePayload } from '@/lib/kunye';
import { isReportOnlyCustomer } from '@/lib/report-only-customers';
import { apiErrorResponse } from '@/lib/http/api-error';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

async function getCustomer(admin: ReturnType<typeof createPgAdminClient>, musteriId: string) {
  const { data, error } = await admin
    .from('musteriler')
    .select('id,musteri,sektor,sorumlu')
    .eq('id', musteriId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  return data;
}

export async function GET(request: Request) {
  try {
    await requireCrmAccessOrThrow();
    const url = new URL(request.url);
    const musteriId = String(url.searchParams.get('musteriId') ?? '').trim();
    if (!musteriId) return NextResponse.json({ message: 'Müşteri bilgisi eksik. Sayfayı yenileyip tekrar deneyin.' }, { status: 400 });

    const admin = createPgAdminClient();
    const musteri = await getCustomer(admin, musteriId);
    if (!musteri) return NextResponse.json({ message: 'Müşteri bulunamadı.' }, { status: 404 });

    if (isReportOnlyCustomer(musteri)) {
      return NextResponse.json({
        kunye: null,
        status: { status: 'Kapsam Dışı', missing: 0, total: 0, missingFields: [] },
        kunyeDisabled: true,
        message: 'Bu müşteri İş Ortağı kapsamındadır; künye açılmaz.',
      });
    }

    const { data, error } = await admin
      .from('v_musteri_kunye_status')
      .select('*')
      .eq('musteri_id', musteriId)
      .maybeSingle();

    if (error) {
      return NextResponse.json(
        { message: `Künye bilgisi okunamadı: ${error.message}` },
        { status: 500 },
      );
    }

    const mappedKunye = mapKunyeDbToUi(
      {
        ...data,
        firma_adi: data?.firma_adi ?? musteri.musteri ?? null,
      },
      await getKunyeOptions(),
    );

    return NextResponse.json({
      kunye: mappedKunye,
      status: getKunyeStatus({
        ...mappedKunye,
        ...(data ?? {}),
        firma_adi: mappedKunye?.firma_adi ?? musteri.musteri ?? null,
        has_kunye_record: Boolean(mappedKunye?.has_kunye_record),
      }),
    });
  } catch (e: any) {
    return apiErrorResponse(e, 'Künye bilgisi yüklenemedi.');
  }
}

export async function POST(req: Request) {
  try {
    const me = await requireCrmAccessOrThrow();
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const musteriId = String(body.musteriId ?? '').trim();
    if (!musteriId) return NextResponse.json({ message: 'Müşteri bilgisi eksik. Sayfayı yenileyip tekrar deneyin.' }, { status: 400 });

    const admin = createPgAdminClient();
    const musteri = await getCustomer(admin, musteriId);
    if (!musteri) return NextResponse.json({ message: 'Müşteri bulunamadı.' }, { status: 404 });

    if (isReportOnlyCustomer(musteri)) {
      return NextResponse.json(
        { message: 'Bu müşteri İş Ortağı kapsamındadır; künye kaydı açılamaz.' },
        { status: 409 },
      );
    }

    const payload = normalizeKunyePayload({
      ...body,
      firma_adi: String(body.firma_adi ?? musteri.musteri ?? ''),
    });

    const record = {
      musteri_id: musteriId,
      ...mapKunyeUiToDb(payload),
      updated_by: String(me.full_name ?? me.email ?? "").trim() || null,
      updated_at: new Date().toISOString(),
    };

    const { error } = await admin.from('musteri_kunye_v2').upsert(record, { onConflict: 'musteri_id' });
    if (error) return NextResponse.json({ message: error.message }, { status: 400 });

    // İş Kolu künyeden de değiştirilebilir; kayıt yeri her zaman MÜŞTERİ
    // kartıdır (musteriler.is_kolu) — künye tablosuna yazılmaz, view müşteri
    // kartından okur. Böylece iki ekran asla farklı değer gösteremez.
    const requestedIsKolu = String(body.is_kolu ?? '').trim();
    if (requestedIsKolu) {
      try {
        const validIsKolu = await assertActiveParameterValue('kunye_is_kolu', requestedIsKolu);
        const { error: isKoluError } = await admin
          .from('musteriler')
          .update({ is_kolu: validIsKolu, updated_at: new Date().toISOString() })
          .eq('id', musteriId);
        if (isKoluError) return NextResponse.json({ message: isKoluError.message }, { status: 400 });
      } catch (isKoluValidationError: any) {
        return NextResponse.json(
          { message: isKoluValidationError?.message || 'Geçersiz İş Kolu değeri.' },
          { status: isKoluValidationError?.status || 400 },
        );
      }
    }

    revalidatePath(`/crm/${musteriId}`);
    revalidatePath('/crm');
    revalidatePath('/crm/customers');

    return NextResponse.json({
      ok: true,
      status: getKunyeStatus({
        ...payload,
        firma_adi: musteri.musteri,
        has_kunye_record: true,
      }),
    });
  } catch (e: any) {
    return apiErrorResponse(e, 'Künye kaydedilemedi.');
  }
}
