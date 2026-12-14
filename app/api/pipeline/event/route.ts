import { NextResponse } from "next/server";
import { routeErrorResponse } from "@/lib/quotes/route-error";
import { createPgAdminClient } from "@/lib/pg/admin";
import { requireActivityCreateOrThrow, userHasPermission } from "@/lib/authz";

export const dynamic = 'force-dynamic';
export const revalidate = 0;

type Body = {
  musteriId: string;
  fazNo: number;
  eventType: string;
  notlar: string;
};

export async function POST(request: Request) {
  try {
    const me = await requireActivityCreateOrThrow();
    const body = (await request.json().catch(() => ({}))) as Body;

    if (!body?.musteriId || !body?.fazNo || !body?.eventType) {
      return NextResponse.json({ error: "Müşteri, faz ve olay tipi zorunlu.", message: "Müşteri, faz ve olay tipi zorunlu." }, { status: 400 });
    }

    const admin = createPgAdminClient();
    const { data: customer, error: customerError } = await admin
      .from('musteriler')
      .select('id,owner_user_id')
      .eq('id', body.musteriId)
      .maybeSingle();
    if (customerError) { console.error("pipeline_event_customer_error", customerError); return NextResponse.json({ error: "Müşteri okunamadı.", message: "Müşteri okunamadı." }, { status: 500 }); }
    if (!customer) return NextResponse.json({ error: 'Müşteri bulunamadı.', message: 'Müşteri bulunamadı.' }, { status: 404 });
    if (!userHasPermission(me, 'customer.read.any') && String(customer.owner_user_id ?? '') !== me.id) {
      return NextResponse.json({ error: 'Bu müşteri için aktivite oluşturma yetkiniz yok.', message: 'Bu müşteri için aktivite oluşturma yetkiniz yok.' }, { status: 403 });
    }
    const actor = String(me.full_name ?? me.email ?? "").trim() || null;

    const { error } = await admin.from("pipeline_eventleri").insert({
      musteri_id: body.musteriId,
      faz_no: body.fazNo,
      iteration_no: 1,
      event_type: body.eventType,
      notlar: body.notlar ?? null,
      owner: me.email,
      created_by: actor,
      created_by_user_id: me.id,
      created_by_email: me.email,
    });

    if (error) { console.error("pipeline_event_insert_error", error); return NextResponse.json({ error: "Pipeline olayı kaydedilemedi.", message: "Pipeline olayı kaydedilemedi." }, { status: 500 }); }
    return NextResponse.json({ ok: true });
  } catch (e: any) {
    return routeErrorResponse(e, "Pipeline olayı kaydedilemedi.");
  }
}
