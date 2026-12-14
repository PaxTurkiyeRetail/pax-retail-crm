import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireTargetsAccessOrThrow } from '@/lib/authz';
import { apiErrorResponse, parseJsonBody } from '@/lib/http/api-error';
import { loadTargetsAdmin, saveCompanyTargets, saveUserTargets } from '@/lib/reports/targets';
import { TARGET_CODES, targetYearOf } from '@/lib/reports/targets-shared';

// Hedefler (v2) — Yönetim › Hedefler (/admin/targets). Çağdaş Bey (10.09.2026): kişi bazlı
// hedefleri yalnız Admin / Super Admin girer (admin.targets.manage).
//   GET ?year=2026 : ortak hedefler + kişi × hedef değerleri (yıl + çeyrek)
//   PUT            : bir kişinin bir yılına ait hedefleri (gönderilmeyen alanlara dokunulmaz)
//   POST           : ORTAK hedefler (haftalık aktivite, ortalama temas) — herkesi etkiler (15.09)
// Ekran görünmese de API yetkiyi kendisi doğrular.

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const valueSchema = z.union([z.number(), z.string(), z.null()]).optional();
const codeKeys = Object.fromEntries(TARGET_CODES.map((code) => [code, valueSchema])) as Record<(typeof TARGET_CODES)[number], typeof valueSchema>;
const quarterKeys = Object.fromEntries(TARGET_CODES.map((code) => [code, z.array(valueSchema).length(4).optional()])) as Record<(typeof TARGET_CODES)[number], z.ZodOptional<z.ZodArray<typeof valueSchema>>>;

const yearSchema = z.number('Yıl sayı olmalı.').int('Yıl tam sayı olmalı.').min(2024, 'Yıl 2024 veya sonrası olmalı.').max(2100, 'Yıl 2100 veya öncesi olmalı.');

const saveSchema = z.object({
  year: yearSchema,
  userId: z.string().uuid('Kullanıcı seçilmeli.'),
  weeklyTotal: valueSchema,
  yearly: z.object(codeKeys).partial().optional(),
  quarterly: z.object(quarterKeys).partial().optional(),
});

export async function GET(request: Request) {
  try {
    await requireTargetsAccessOrThrow();
    const url = new URL(request.url);
    const year = targetYearOf(url.searchParams.get('year'), new Date().getFullYear());
    const payload = await loadTargetsAdmin(year);
    return NextResponse.json(payload, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return apiErrorResponse(error, 'Hedefler yüklenemedi.');
  }
}

const companySchema = z.object({
  year: yearSchema,
  values: z.object(codeKeys).partial(),
});

export async function POST(request: Request) {
  try {
    const actor = await requireTargetsAccessOrThrow();
    const input = await parseJsonBody(request, companySchema);
    const company = await saveCompanyTargets(actor, { year: input.year, values: input.values });
    return NextResponse.json({ company });
  } catch (error) {
    return apiErrorResponse(error, 'Ortak hedefler kaydedilemedi.');
  }
}

export async function PUT(request: Request) {
  try {
    const actor = await requireTargetsAccessOrThrow();
    const input = await parseJsonBody(request, saveSchema);
    const user = await saveUserTargets(actor, {
      year: input.year,
      userId: input.userId,
      weeklyTotal: input.weeklyTotal,
      yearly: input.yearly,
      quarterly: input.quarterly,
    });
    return NextResponse.json({ user });
  } catch (error) {
    return apiErrorResponse(error, 'Hedefler kaydedilemedi.');
  }
}
