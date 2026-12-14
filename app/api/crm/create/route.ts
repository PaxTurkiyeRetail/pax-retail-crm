import { NextResponse } from "next/server";
import { isPosTeblig } from '@/lib/pos-teblig';
import { revalidatePath } from "next/cache";
import { requirePermissionOrThrow, userHasPermission } from "@/lib/authz";
import { tryRecordAuditEvent } from "@/lib/audit";
import { createPgAdminClient } from "@/lib/pg/admin";
import { customerNameKey, similarCustomerNames } from '@/lib/customer-name';
import { db } from '@/lib/db';
import { CustomerNameConflictError, withCustomerNameGuard } from '@/lib/customer-name-conflict';
import { CUSTOMER_NAME_MAX, HAVUZ_ACCOUNT_NAME, LEGACY_INTEGRATION_ENUM_VALUES } from "@/lib/crm";
import { resolveCustomerTypeForSector } from "@/lib/report-only-customers";
import { assertActiveParameterValue } from "@/lib/system-parameters";

export const dynamic = 'force-dynamic';
export const revalidate = 0;

type Body = {
    musteri?: string;
    confirm_similar?: boolean;
    sektor?: string | null;
    entegrasyon_tipi?: string | null;
    satis_olasiligi?: string | null;
    sorumlu?: string | null;
    owner_user_id?: string | null;
    customer_type?: string | null;
    pipeline_policy?: string | null;
    is_kolu?: string | null;
    pos_teblig?: string | null;
    satici_etiketi?: string | null;
};

const legacyIntegrationValues = new Set<string>(LEGACY_INTEGRATION_ENUM_VALUES);

export async function POST(req: Request) {
    let me: Awaited<ReturnType<typeof requirePermissionOrThrow>>;

    try {
        me = await requirePermissionOrThrow('customer.create');
    } catch (e: any) {
        return NextResponse.json(
            { message: "Müşteri eklemek için yetkiniz yok." },
            { status: e?.status || 401 }
        );
    }

    const body = (await req.json().catch(() => ({}))) as Body;

    // Büyük harfe çevirip kaydediyoruz; aksi halde "Ovolt" / "OVOLT" gibi
    // aynı şirket farklı yazımla iki kayıt olarak açılabiliyordu.
    const musteri = (body.musteri ?? "").trim().toLocaleUpperCase('tr-TR');
    if (!musteri) {
        return NextResponse.json(
            { message: "Müşteri adı zorunlu." },
            { status: 400 }
        );
    }
    if (musteri.length > CUSTOMER_NAME_MAX) {
        return NextResponse.json({ message: `Müşteri adı en fazla ${CUSTOMER_NAME_MAX} karakter olabilir.` }, { status: 400 });
    }

    const admin = createPgAdminClient();
    if (!customerNameKey(musteri)) return NextResponse.json({ message: 'Müşteri adı harf veya rakam içermelidir.' }, { status: 400 });

    // Yazım hatalı olası mükerrer: engellemez, kullanıcıdan onay ister (confirm_similar=true ile geçer).
    if (body.confirm_similar !== true) {
        const names = await db.query<{ musteri: string }>('select musteri from public.musteriler where musteri is not null');
        const similar = similarCustomerNames(musteri, names.rows.map((row) => row.musteri));
        if (similar.length) {
            return NextResponse.json(
                { code: 'similar_customer', similar, message: `Benzer firma var: ${similar.join(', ')}` },
                { status: 409 },
            );
        }
    }

    const sektor =
        body.sektor != null && String(body.sektor).trim()
            ? String(body.sektor).trim()
            : null;

    const entegrasyon_tipi =
        body.entegrasyon_tipi != null && String(body.entegrasyon_tipi).trim()
            ? String(body.entegrasyon_tipi).trim()
            : null;

    const satis_olasiligi =
        body.satis_olasiligi != null && String(body.satis_olasiligi).trim()
            ? String(body.satis_olasiligi).trim()
            : null;

    // İş Kolu (Retail / Vertical / Bank): müşteri kartının zorunlu sınıflandırması.
    // Boş gelirse Retail varsayılır; raporlar iş kolu kırılımını bu alandan okur.
    const requestedIsKolu = String(body.is_kolu ?? '').trim() || 'Retail';

    const requestedPos = String(body.pos_teblig ?? '').trim();
    const posTeblig = requestedPos ? (isPosTeblig(requestedPos) ? requestedPos : undefined) : null;
    if (posTeblig === undefined) return NextResponse.json({ message: 'Geçersiz EFT-POS / 507 değeri.' }, { status: 400 });

    let isKolu = 'Retail';
    try {
        const [, , , resolvedIsKolu] = await Promise.all([
            assertActiveParameterValue('crm_sector', sektor, { optional: true }),
            assertActiveParameterValue('crm_integration_type', entegrasyon_tipi, { optional: true }),
            assertActiveParameterValue('crm_sales_probability', satis_olasiligi, { optional: true }),
            assertActiveParameterValue('kunye_is_kolu', requestedIsKolu),
        ]);
        isKolu = resolvedIsKolu;
    } catch (error: any) {
        return NextResponse.json({ message: error?.message || 'Geçersiz ana veri değeri.' }, { status: error?.status || 400 });
    }

    const myName = (me.full_name ?? "").trim();
    if (!myName) {
        return NextResponse.json(
            { message: "Kullanıcı adı/soyadı boş. allowed_users.full_name doldurulmalı." },
            { status: 400 }
        );
    }

    const canAssign = userHasPermission(me, 'customer.assign');
    const canManageClassification = userHasPermission(me, 'customer.classification.manage');
    let customerType = 'standard';
    let pipelinePolicy = 'phase_required';
    if (canManageClassification) {
        try {
            customerType = await assertActiveParameterValue('crm_customer_type', body.customer_type || 'standard');
            pipelinePolicy = await assertActiveParameterValue('crm_pipeline_policy', body.pipeline_policy || 'phase_required');
        } catch (error: any) {
            return NextResponse.json({ message: error?.message || 'Geçersiz müşteri politikası.' }, { status: error?.status || 400 });
        }
    }
    // Sektor IS ORTAGI ise musteri tipi de Is Ortagi'na cekilir; aksi halde
    // aktivite ekrani is ortagi fazlari yerine 25 fazli musteri listesini
    // gosterir. Siniflandirma yetkisi olmayan kullanicilar icin de gecerlidir.
    customerType = resolveCustomerTypeForSector({ sektor, customerType });
    const requestedOwner = (body.sorumlu ?? "").trim() || myName;
    const requestedOwnerUserId = String(body.owner_user_id ?? '').trim() || null;
    let sorumlu = myName;
    let ownerUserId: string | null = me.id;

    if (canAssign && !requestedOwnerUserId && requestedOwner === HAVUZ_ACCOUNT_NAME) {
        sorumlu = HAVUZ_ACCOUNT_NAME;
        ownerUserId = null;
    } else if (canAssign && requestedOwnerUserId && requestedOwnerUserId !== me.id) {
        const { data: ownerUser, error: ownerError } = await admin
            .from('allowed_users')
            .select('id,full_name,email')
            .eq('is_active', true)
            .eq('id', requestedOwnerUserId)
            .maybeSingle();
        if (ownerError) return NextResponse.json({ message: ownerError.message }, { status: 500 });
        if (!ownerUser) return NextResponse.json({ message: 'Sorumlu aktif bir kullanıcı olmalıdır.' }, { status: 400 });
        ownerUserId = String(ownerUser.id);
        sorumlu = String(ownerUser.full_name ?? ownerUser.email ?? '').trim();
    } else if (canAssign && !requestedOwnerUserId && requestedOwner !== myName) {
        // Eski istemciler için geçici uyumluluk. Yeni UI her zaman UUID yollar.
        // Ad veya e-posta ile eşleme: değer filtre metnine gömülmez, iki ayrı eq sorgusu yapılır.
        const findOwner = (column: 'full_name' | 'email') => admin
            .from('allowed_users')
            .select('id,full_name,email')
            .eq('is_active', true)
            .eq(column, requestedOwner)
            .limit(1)
            .maybeSingle();
        let { data: ownerUser, error: ownerError } = await findOwner('full_name');
        if (!ownerError && !ownerUser) ({ data: ownerUser, error: ownerError } = await findOwner('email'));
        if (ownerError) return NextResponse.json({ message: ownerError.message }, { status: 500 });
        if (!ownerUser) return NextResponse.json({ message: 'Sorumlu aktif bir kullanıcı olmalıdır.' }, { status: 400 });
        ownerUserId = String(ownerUser.id);
        sorumlu = String(ownerUser.full_name ?? ownerUser.email ?? '').trim();
    }

    let data: { id: string };
    try {
        data = await withCustomerNameGuard(musteri, null, async (client) => {
            const result = await client.query<{ id: string }>(
                `insert into public.musteriler (musteri, sektor, entegrasyon_tipi, integration_type_key, satis_olasiligi, sorumlu, owner_user_id, customer_type, pipeline_policy, is_kolu, pos_teblig)
                 values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id`,
                [musteri, sektor, entegrasyon_tipi && legacyIntegrationValues.has(entegrasyon_tipi) ? entegrasyon_tipi : null, entegrasyon_tipi, satis_olasiligi, sorumlu, ownerUserId, customerType, pipelinePolicy, isKolu, posTeblig],
            );
            return result.rows[0];
        });
    } catch (error: any) {
        const duplicate = error instanceof CustomerNameConflictError || (error?.code === '23505' && error?.constraint === 'musteriler_name_key_guard');
        return NextResponse.json({ message: duplicate ? 'Mevcut müşteri: bu isimde bir kayıt zaten var.' : error?.message || 'Müşteri kaydedilemedi.' }, { status: duplicate ? 409 : 400 });
    }

    // Hunter / Farmer etiketi künyede (musteri_kunye_v2.satici_etiketi) tutulur;
    // yeni müşteri varsayılan olarak Hunter açılır (Çağdaş Bey, 07.09). İş ortağı
    // kayıtlarına künye açılmaz (report-only), onlar atlanır.
    const saticiEtiketi = String(body.satici_etiketi ?? '').trim() === 'Farmer' ? 'Farmer' : 'Hunter';
    if (data?.id && customerType !== 'business_partner') {
        const { error: kunyeError } = await admin
            .from('musteri_kunye_v2')
            .upsert({ musteri_id: String(data.id), satici_etiketi: saticiEtiketi, updated_by: myName, updated_at: new Date().toISOString() }, { onConflict: 'musteri_id' });
        if (kunyeError) console.warn('[crm/create] satici_etiketi yazılamadı:', kunyeError.message);
    }

    await tryRecordAuditEvent({ actorId: me.id, actorEmail: me.email, action: 'customer.created', resourceType: 'customer', resourceId: String(data?.id), after: { musteri, sektor, entegrasyon_tipi, satis_olasiligi, sorumlu, owner_user_id: ownerUserId, customer_type: customerType, pipeline_policy: pipelinePolicy, is_kolu: isKolu, pos_teblig: posTeblig } });
    revalidatePath('/crm/customers');
    return NextResponse.json({ ok: true, id: data?.id });
}
