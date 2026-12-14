import 'server-only';
import { z } from 'zod';
import { db } from '@/lib/db';
import { ApiError } from '@/lib/http/api-error';
import type { ConsignmentRow } from './shared';

const dayKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Tarih YYYY-AA-GG olmalı.');
const optText = z.string().trim().max(200).optional().nullable().transform((v) => v || null);

// Bir müşteriye birden çok ürün: her kalem model + adet; seri no opsiyonel (girilirse adet kadar).
const itemSchema = z.object({
  model: z.string().trim().min(1, 'Model seçin.').max(120),
  quantity: z.coerce.number().int().min(1, 'Adet en az 1.').max(500),
  serials: z.array(z.string().trim().min(1).max(80)).max(500).default([]),
}).refine((item) => item.serials.length === 0 || item.serials.length === item.quantity, {
  message: 'Seri no sayısı adetle aynı olmalı (ya da seri no boş bırakın).',
});

export const consignmentCreateSchema = z.object({
  customer_id: z.guid('Müşteri seçin.'),
  items: z.array(itemSchema).min(1, 'En az bir ürün ekleyin.').max(50),
  consignment_date: dayKey,
  duration_days: z.coerce.number().int().min(1, 'Süre en az 1 gün.').max(3650),
  contact_name: optText,
  contact_gsm: z.string().trim().max(30).optional().nullable().transform((v) => v || null),
  note: z.string().trim().max(1000).optional().nullable().transform((v) => v || null),
});

export const consignmentUpdateSchema = z.object({
  id: z.guid(),
  model: z.string().trim().min(1).max(120),
  serial_no: z.string().trim().max(80).optional().nullable().transform((v) => v || null),
  consignment_date: dayKey,
  duration_days: z.coerce.number().int().min(1).max(3650),
  contact_name: optText,
  contact_gsm: z.string().trim().max(30).optional().nullable().transform((v) => v || null),
  note: z.string().trim().max(1000).optional().nullable().transform((v) => v || null),
  status: z.enum(['active', 'returned', 'sold']),
  closed_date: dayKey.optional().nullable(),
});

const SELECT = `
  select c.id::text, c.customer_id::text, btrim(m.musteri) as musteri, nullif(btrim(m.sorumlu), '') as sorumlu,
         c.model, c.serial_no, to_char(c.consignment_date, 'YYYY-MM-DD') as consignment_date, c.duration_days,
         to_char(c.consignment_date + c.duration_days, 'YYYY-MM-DD') as due_date,
         c.contact_name, c.contact_gsm, c.status, to_char(c.closed_date, 'YYYY-MM-DD') as closed_date,
         c.note, c.created_by_name
  from public.crm_consignments c
  join public.musteriler m on m.id = c.customer_id
`;

export async function listConsignments(opts: { owner: string | null }): Promise<ConsignmentRow[]> {
  const result = await db.query(
    `${SELECT} where ($1::text is null or btrim(m.sorumlu) = $1) order by m.musteri, c.model, c.serial_no`,
    [opts.owner],
  );
  return result.rows.map((row: any) => ({ ...row, duration_days: Number(row.duration_days) }));
}

function uniqueViolation(error: unknown) {
  return (error as { code?: string })?.code === '23505';
}

async function activeSerialOwners(serials: string[], exceptId: string | null) {
  const result = await db.query<{ serial_no: string; musteri: string }>(
    `select c.serial_no, btrim(m.musteri) as musteri from public.crm_consignments c join public.musteriler m on m.id = c.customer_id
     where c.status = 'active' and upper(btrim(c.serial_no)) = any($1::text[]) and ($2::uuid is null or c.id <> $2::uuid)`,
    [serials.map((s) => s.trim().toUpperCase()), exceptId],
  );
  return result.rows;
}

export async function createConsignments(
  actor: { id: string; name: string },
  input: z.infer<typeof consignmentCreateSchema>,
) {
  const allSerials = input.items.flatMap((item) => item.serials);
  const upper = allSerials.map((s) => s.toUpperCase());
  const dup = upper.find((s, i) => upper.indexOf(s) !== i);
  if (dup) throw new ApiError('SERIAL_DUPLICATE', `Seri no iki kez girilmiş: ${dup}`, 400);
  const clash = allSerials.length ? await activeSerialOwners(allSerials, null) : [];
  if (clash.length) {
    throw new ApiError('SERIAL_IN_USE', `Bu seri no'lar zaten müşteride görünüyor: ${clash.map((c) => `${c.serial_no} (${c.musteri})`).join(', ')}`, 409);
  }
  const total = input.items.reduce((sum, item) => sum + item.quantity, 0);
  if (total > 500) throw new ApiError('TOO_MANY', 'Tek seferde en çok 500 cihaz girilebilir.', 400);
  const client = await db.connect();
  try {
    await client.query('begin');
    for (const item of input.items) {
      for (let i = 0; i < item.quantity; i += 1) {
        await client.query(
          `insert into public.crm_consignments
             (customer_id, model, serial_no, consignment_date, duration_days, contact_name, contact_gsm, note, created_by, created_by_name)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [input.customer_id, item.model, item.serials[i] ?? null, input.consignment_date, input.duration_days,
            input.contact_name, input.contact_gsm, input.note, actor.id, actor.name],
        );
      }
    }
    await client.query('commit');
    return total;
  } catch (error) {
    await client.query('rollback').catch(() => undefined);
    if (uniqueViolation(error)) throw new ApiError('SERIAL_IN_USE', 'Seri no zaten başka bir müşteride görünüyor.', 409);
    throw error;
  } finally {
    client.release();
  }
}

export async function updateConsignment(input: z.infer<typeof consignmentUpdateSchema>) {
  if (input.status === 'active' && input.serial_no) {
    const clash = await activeSerialOwners([input.serial_no], input.id);
    if (clash.length) throw new ApiError('SERIAL_IN_USE', `Seri no zaten müşteride: ${clash[0].musteri}`, 409);
  }
  const closedDate = input.status === 'active' ? null : (input.closed_date ?? null);
  try {
    const result = await db.query(
      `update public.crm_consignments set model=$2, serial_no=$3, consignment_date=$4, duration_days=$5,
         contact_name=$6, contact_gsm=$7, note=$8, status=$9,
         closed_date = case when $9 = 'active' then null else coalesce($10::date, closed_date, current_date) end,
         updated_at=now()
       where id=$1`,
      [input.id, input.model, input.serial_no, input.consignment_date, input.duration_days,
        input.contact_name, input.contact_gsm, input.note, input.status, closedDate],
    );
    if (!result.rowCount) throw new ApiError('NOT_FOUND', 'Kayıt bulunamadı.', 404);
  } catch (error) {
    if (uniqueViolation(error)) throw new ApiError('SERIAL_IN_USE', 'Seri no zaten başka bir müşteride görünüyor.', 409);
    throw error;
  }
}
