import fs from 'node:fs/promises';
import path from 'node:path';
import { NextResponse } from 'next/server';
import { getUserDepartments, requireReportsAccessOrThrow } from '@/lib/authz';
import { buildEntegrasyonRaporu } from '@/lib/reports/entegrasyon-raporu';
import { assembleDeck, buildEntegrasyonSlides, POS_GROUPS } from '@/lib/reports/entegrasyon-pptx';
import { getSystemParameterBoolean } from '@/lib/system-parameters';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

// KasaPOS Entegrasyon Raporu sunumu: same data as the screen, split by EFT-POS / 507.
// ?isKolu=Retail&pos=vuk507 narrows it; empty pos = every group.
export async function GET(request: Request) {
  try {
    const me = await requireReportsAccessOrThrow();
    if (!(await getSystemParameterBoolean('system_pptx_download_enabled', true))) {
      return NextResponse.json({ message: 'PPTX indirme sistem parametresinden kapalı.' }, { status: 403 });
    }
    const url = new URL(request.url);
    const posRaw = String(url.searchParams.get('pos') ?? '').trim();
    const pos = POS_GROUPS.some((g) => g.key === posRaw) ? posRaw : '';
    const payload = await buildEntegrasyonRaporu({
      isKolu: String(url.searchParams.get('isKolu') ?? '').trim(),
      allowedDepartments: await getUserDepartments(me),
    });
    const today = new Date();
    const posLabel = POS_GROUPS.find((g) => g.key === pos)?.label ?? '';
    const scope = [payload.filters.isKolu, posLabel].filter(Boolean).join(' · ');
    const slides = buildEntegrasyonSlides(payload.rows, { today, scope, pos });
    const template = await fs.readFile(path.join(process.cwd(), 'templates', 'takip-listesi-template.pptx'));
    const brandDir = path.join(process.cwd(), 'templates', 'brand');
    const buffer = await assembleDeck(template, slides, {
      background: await fs.readFile(path.join(brandDir, 'pax-antet-bg.png')),
      logo: await fs.readFile(path.join(brandDir, 'pax-logo.png')),
    });
    const stamp = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const fileName = `entegrasyon-durumu-${pos || 'hepsi'}-${stamp}.pptx`;
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        'Content-Disposition': `attachment; filename="${fileName}"`,
        'X-Slide-Count': String(slides.length),
        'Cache-Control': 'no-store',
      },
    });
  } catch (error: any) {
    return NextResponse.json({ message: error?.message || 'Sunum oluşturulamadı.' }, { status: error?.status || 500 });
  }
}
