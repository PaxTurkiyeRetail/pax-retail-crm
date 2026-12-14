import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { assertOwnedResourceAccess, requireCrmAccessOrThrow, userHasPermission } from '@/lib/authz';
import { createPgAdminClient } from '@/lib/pg/admin';
import { customerNameKey } from '@/lib/customer-name';
import { CustomerNameConflictError, withCustomerNameGuard } from '@/lib/customer-name-conflict';
import { CUSTOMER_NAME_MAX, HAVUZ_ACCOUNT_NAME, LEGACY_INTEGRATION_ENUM_VALUES } from '@/lib/crm';
import { resolveCustomerTypeForSector } from '@/lib/report-only-customers';
import { tryRecordAuditEvent } from '@/lib/audit';
import { assertActiveParameterValue } from '@/lib/system-parameters';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

type Body = {
  musteriId?: string;
  musteri?: string;
  sektor?: string | null;
  entegrasyon_tipi?: string | null;
  satis_olasiligi?: string | null;
  sorumlu?: string | null;
  owner_user_id?: string | null;
  customer_type?: string | null;
  pipeline_policy?: string | null;
  is_kolu?: string | null;
};

const legacyIntegrationValues = new Set<string>(LEGACY_INTEGRATION_ENUM_VALUES);

export async function POST(req: Request) {
  let me: Awaited<ReturnType<typeof requireCrmAccessOrThrow>>;
  try {
    me = await requireCrmAccessOrThrow();
  } catch (e: any) {
    return NextResponse.json({ message: 'Bu işlem için oturum açmanız ve yetkiniz olması gerekir.' }, { status: e?.status || 401 });
  }

  const body = (await req.json().catch(() => ({}))) as Body;
  const musteriId = String(body.musteriId ?? '').trim();
  if (!musteriId) return NextResponse.json({ message: 'Müşteri bilgisi eksik. Sayfayı yenileyip tekrar deneyin.' }, { status: 400 });

  const musteri = String(body.musteri ?? '').trim().toLocaleUpperCase('tr-TR');
  if (!musteri) return NextResponse.json({ message: 'Müşteri adı zorunlu.' }, { status: 400 });
  if (musteri.length > CUSTOMER_NAME_MAX) return NextResponse.json({ message: `Müşteri adı en fazla ${CUSTOMER_NAME_MAX} karakter olabilir.` }, { status: 400 });

  const sektor = body.sektor ? String(body.sektor).trim() : null;
  const entegrasyon_tipi = body.entegrasyon_tipi ? String(body.entegrasyon_tipi).trim() : null;
  // Satış olasılığı formdan kaldırıldı (08.09): alan gönderilmezse mevcut değer korunur,
  // gönderilirse (eski istemci / API) eski davranış.
  const satisOlasiligiProvided = Object.prototype.hasOwnProperty.call(body, 'satis_olasiligi');
  const satisOlasiligiInput = body.satis_olasiligi ? String(body.satis_olasiligi).trim() : null;
  const sorumlu = body.sorumlu ? String(body.sorumlu).trim() : null;

  const admin = createPgAdminClient();
  const { data: currentRow, error: currentRowError } = await admin
    .from('musteriler')
    .select('id,musteri,sorumlu,owner_user_id,sektor,entegrasyon_tipi,integration_type_key,satis_olasiligi,customer_type,pipeline_policy,is_kolu,is_ortagi_tipi')
    .eq('id', musteriId)
    .maybeSingle();

  if (currentRowError) return NextResponse.json({ message: currentRowError.message }, { status: 500 });
  if (!currentRow) return NextResponse.json({ message: 'Müşteri bulunamadı.' }, { status: 404 });
  try {
    assertOwnedResourceAccess({ user: me, resource: currentRow, ownPermission: 'customer.update.own', anyPermission: 'customer.update.any' });
  } catch {
    return NextResponse.json({ message: 'Müşteri bulunamadı veya erişim yetkiniz yok.' }, { status: 404 });
  }
  const satis_olasiligi: string | null = satisOlasiligiProvided ? satisOlasiligiInput : (currentRow.satis_olasiligi ?? null);

  if (!customerNameKey(musteri)) return NextResponse.json({ message: 'Müşteri adı harf veya rakam içermelidir.' }, { status: 400 });

  const currentIntegration = String(currentRow.integration_type_key ?? currentRow.entegrasyon_tipi ?? '').trim() || null;
  // İş Kolu: gönderilmediyse mevcut değer korunur (eski istemci uyumu); hiç yoksa Retail.
  const currentIsKolu = String(currentRow.is_kolu ?? '').trim();
  const isKolu = String(body.is_kolu ?? '').trim() || currentIsKolu || 'Retail';
  try {
    await Promise.all([
      sektor !== (currentRow.sektor ?? null)
        ? assertActiveParameterValue('crm_sector', sektor, { optional: true })
        : Promise.resolve(sektor),
      entegrasyon_tipi !== currentIntegration
        ? assertActiveParameterValue('crm_integration_type', entegrasyon_tipi, { optional: true })
        : Promise.resolve(entegrasyon_tipi),
      satis_olasiligi !== (currentRow.satis_olasiligi ?? null)
        ? assertActiveParameterValue('crm_sales_probability', satis_olasiligi, { optional: true })
        : Promise.resolve(satis_olasiligi),
      isKolu !== currentIsKolu
        ? assertActiveParameterValue('kunye_is_kolu', isKolu)
        : Promise.resolve(isKolu),
    ]);
  } catch (error: any) {
    return NextResponse.json({ message: error?.message || 'Geçersiz ana veri değeri.' }, { status: error?.status || 400 });
  }

  // Sorumlu değişikliğinde aktif kullanıcı listesiyle engelleme yapmıyoruz.
  // CRM ekranındaki mevcut/filtrelenmiş sorumlu isimleri veya manuel taşınmış hesaplar kaydedilebilir.

  const requestedOwner = sorumlu || String(currentRow.sorumlu ?? "").trim() || null;
  const ownerIdWasProvided = Object.prototype.hasOwnProperty.call(body, 'owner_user_id');
  const requestedOwnerUserId = String(body.owner_user_id ?? '').trim() || null;
  let ownerUserId = currentRow.owner_user_id ? String(currentRow.owner_user_id) : null;
  let resolvedOwner = requestedOwner;
  if (ownerIdWasProvided && requestedOwnerUserId !== ownerUserId) {
    if (!userHasPermission(me, 'customer.assign')) return NextResponse.json({ message: 'Müşteri sorumlusunu değiştirme yetkiniz yok.' }, { status: 403 });
    if (!requestedOwnerUserId) {
      ownerUserId = null;
      resolvedOwner = HAVUZ_ACCOUNT_NAME;
    } else {
      const { data: ownerUser, error: ownerError } = await admin
        .from('allowed_users')
        .select('id,full_name,email')
        .eq('is_active', true)
        .eq('id', requestedOwnerUserId)
        .maybeSingle();
      if (ownerError) return NextResponse.json({ message: ownerError.message }, { status: 500 });
      if (!ownerUser) return NextResponse.json({ message: 'Sorumlu aktif bir kullanıcı olmalıdır.' }, { status: 400 });
      ownerUserId = String(ownerUser.id);
      resolvedOwner = String(ownerUser.full_name ?? ownerUser.email ?? '').trim();
    }
  } else if (!ownerIdWasProvided && requestedOwner !== String(currentRow.sorumlu ?? '').trim()) {
    // Eski istemci uyumluluğu; yeni UI owner_user_id gönderir.
    if (!userHasPermission(me, 'customer.assign')) return NextResponse.json({ message: 'Müşteri sorumlusunu değiştirme yetkiniz yok.' }, { status: 403 });
    if (requestedOwner === HAVUZ_ACCOUNT_NAME || !requestedOwner) {
      ownerUserId = null;
      resolvedOwner = HAVUZ_ACCOUNT_NAME;
    } else {
      // Değer filtre metnine gömülmez: önce ad, bulunamazsa e-posta ile ayrı eq sorgusu.
      const findOwner = (column: 'full_name' | 'email') => admin.from('allowed_users').select('id,full_name,email').eq('is_active', true).eq(column, requestedOwner).limit(1).maybeSingle();
      let { data: ownerUser, error: ownerError } = await findOwner('full_name');
      if (!ownerError && !ownerUser) ({ data: ownerUser, error: ownerError } = await findOwner('email'));
      if (ownerError) return NextResponse.json({ message: ownerError.message }, { status: 500 });
      if (!ownerUser) return NextResponse.json({ message: 'Sorumlu aktif bir kullanıcı olmalıdır.' }, { status: 400 });
      ownerUserId = String(ownerUser.id);
      resolvedOwner = String(ownerUser.full_name ?? ownerUser.email ?? '').trim();
    }
  }
  const actorName = String(me.full_name ?? me.email ?? "").trim() || null;
  let customerType = String(currentRow.customer_type ?? 'standard');
  let pipelinePolicy = String(currentRow.pipeline_policy ?? 'phase_required');
  const requestedCustomerType = String(body.customer_type ?? customerType).trim() || customerType;
  const requestedPipelinePolicy = String(body.pipeline_policy ?? pipelinePolicy).trim() || pipelinePolicy;
  if (requestedCustomerType !== customerType || requestedPipelinePolicy !== pipelinePolicy) {
    if (!userHasPermission(me, 'customer.classification.manage')) {
      return NextResponse.json({ message: 'Müşteri tipi veya pipeline politikası değiştirme yetkiniz yok.' }, { status: 403 });
    }
    try {
      customerType = await assertActiveParameterValue('crm_customer_type', requestedCustomerType);
      pipelinePolicy = await assertActiveParameterValue('crm_pipeline_policy', requestedPipelinePolicy);
    } catch (error: any) {
      return NextResponse.json({ message: error?.message || 'Geçersiz müşteri politikası.' }, { status: error?.status || 400 });
    }
  }

  // Sektor IS ORTAGI'na cevrildiginde musteri tipi de Is Ortagi olur (yalnizca
  // tip dokunulmamis 'standard' ise); boylece aktivite ekrani 14 fazli is ortagi
  // listesini gosterir. Bilincli 'report_only' secimi korunur.
  if (!Object.prototype.hasOwnProperty.call(body, 'customer_type')) {
    customerType = resolveCustomerTypeForSector({ sektor, customerType });
  }

  // Musteri Tipi business_partner disina cekildiginde is_ortagi_tipi
  // (Entegrasyon/Donanim Firmasi) yetim kalmasin diye temizlenir.
  const isOrtagiTipi = customerType === 'business_partner' ? (currentRow.is_ortagi_tipi ?? null) : null;

  try {
    await withCustomerNameGuard(musteri, musteriId, async (client) => {
      const result = await client.query(
        `update public.musteriler set musteri=$1, sektor=$2, entegrasyon_tipi=$3, integration_type_key=$4,
         satis_olasiligi=$5, sorumlu=$6, owner_user_id=$7, customer_type=$8, is_ortagi_tipi=$9,
         pipeline_policy=$10, is_kolu=$11, updated_by=$12, updated_at=$13 where id=$14`,
        [musteri, sektor, entegrasyon_tipi && legacyIntegrationValues.has(entegrasyon_tipi) ? entegrasyon_tipi : null, entegrasyon_tipi,
          satis_olasiligi, resolvedOwner, ownerUserId, customerType, isOrtagiTipi, pipelinePolicy, isKolu, actorName, new Date().toISOString(), musteriId],
      );
      if (result.rowCount !== 1) throw new Error('Müşteri bulunamadı.');
    });
  } catch (error: any) {
    const duplicate = error instanceof CustomerNameConflictError || (error?.code === '23505' && error?.constraint === 'musteriler_name_key_guard');
    return NextResponse.json({ message: duplicate ? 'Mevcut müşteri: bu isimde bir kayıt zaten var.' : error?.message || 'Müşteri güncellenemedi.' }, { status: duplicate ? 409 : 400 });
  }
  await tryRecordAuditEvent({ actorId: me.id, actorEmail: me.email, action: 'customer.updated', resourceType: 'customer', resourceId: musteriId, before: currentRow, after: { musteri, sektor, entegrasyon_tipi, satis_olasiligi, sorumlu: resolvedOwner, owner_user_id: ownerUserId, customer_type: customerType, pipeline_policy: pipelinePolicy, is_kolu: isKolu } });
  revalidatePath('/crm/customers');
  return NextResponse.json({ ok: true, message: 'Müşteri kaydı güncellendi.' });
}
