import { NextResponse } from 'next/server';
import { assertOwnedResourceAccess, requireCrmAccessOrThrow } from '@/lib/authz';
import { createPgAdminClient } from '@/lib/pg/admin';
import { getKunyeStatus, mapKunyeDbToUi } from '@/lib/kunye';
import { appendLastStayedPhase } from '@/lib/crm-phase-history';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(request: Request) {
  try {
    const me = await requireCrmAccessOrThrow();
    const url = new URL(request.url);
    const musteriId = String(url.searchParams.get('id') ?? url.searchParams.get('musteriId') ?? '').trim();
    if (!musteriId) return NextResponse.json({ message: 'Müşteri bilgisi eksik. Sayfayı yenileyip tekrar deneyin.' }, { status: 400 });

    const admin = createPgAdminClient();
    const { data: musteri, error } = await admin
      .from('musteriler')
      .select('id,musteri,sektor,entegrasyon_tipi,satis_olasiligi,sorumlu,owner_user_id,customer_type,is_ortagi_tipi,integration_enabled,pos_teblig')
      .eq('id', musteriId)
      .maybeSingle();

    if (error) return NextResponse.json({ message: error.message }, { status: 500 });
    if (!musteri) return NextResponse.json({ message: 'Müşteri bulunamadı.' }, { status: 404 });
    assertOwnedResourceAccess({ user: me, resource: musteri, ownPermission: 'customer.read', anyPermission: 'customer.read.any' });
    const { data: phaseView } = await admin
      .from('vw_crm_musteriler')
      .select('musteri_id,aktif_faz_no,aktif_faz_adi')
      .eq('musteri_id', musteriId)
      .maybeSingle();

    const [{ data: roleRows }, { data: pipelineStates }] = await Promise.all([
      admin.from('organization_roles').select('role_key,subtype,is_active').eq('customer_id', musteriId),
      admin.from('organization_pipeline_states').select('context_key,active_phase_no,status').eq('customer_id', musteriId),
    ]);
    const customerRole = (roleRows ?? []).find((row: any) => row.role_key === 'customer');
    const partnerRole = (roleRows ?? []).find((row: any) => row.role_key === 'business_partner');
    const customerPipeline = (pipelineStates ?? []).find((row: any) => row.context_key === 'customer');
    const partnerPipeline = (pipelineStates ?? []).find((row: any) => row.context_key === 'business_partner');

    const { data: kunye, error: kunyeError } = await admin.from('v_musteri_kunye_status').select('*').eq('musteri_id', musteriId).maybeSingle();
    if (kunyeError && !/relation .* does not exist/i.test(kunyeError.message)) {
      return NextResponse.json({ message: kunyeError.message }, { status: 500 });
    }

    const enrichedCustomer = (await appendLastStayedPhase([{
      ...musteri,
      musteri_id: musteriId,
      aktif_faz_no: customerPipeline?.active_phase_no ?? (phaseView as any)?.aktif_faz_no ?? null,
      aktif_faz_adi: (phaseView as any)?.aktif_faz_adi ?? null,
      has_customer_role: Boolean(customerRole?.is_active),
      has_business_partner_role: Boolean(partnerRole?.is_active),
      partner_subtype: partnerRole?.subtype ?? null,
      customer_phase_no: customerPipeline?.active_phase_no ?? null,
      customer_phase_status: customerPipeline?.status ?? null,
      partner_phase_no: partnerPipeline?.active_phase_no ?? null,
      partner_phase_status: partnerPipeline?.status ?? null,
      integration_enabled: Boolean(musteri.integration_enabled),
      integration_phase_no: partnerPipeline?.active_phase_no ?? null,
      integration_phase_status: partnerPipeline?.status ?? null,
    }]))[0];

    const mappedKunye = mapKunyeDbToUi(kunye ?? null);
    return NextResponse.json({
      musteri: enrichedCustomer,
      kunye: mappedKunye,
      kunyeStatus: getKunyeStatus({ ...mappedKunye, ...(kunye ?? {}), firma_adi: musteri.musteri, has_kunye_record: Boolean(mappedKunye), customer_type: musteri.customer_type })
    });
  } catch (e: any) {
    return NextResponse.json({ message: 'Bu işlem için oturum açmanız ve yetkiniz olması gerekir.' }, { status: e?.status || 401 });
  }
}
