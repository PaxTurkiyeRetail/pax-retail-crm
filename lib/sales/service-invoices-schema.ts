import { z } from 'zod';
import { SERVICE_CURRENCIES } from '@/lib/sales/service-invoices-shared';

// Hizmet faturası API gövdesi (create / update ortak). Route dosyaları yalnız handler dışa
// aktarabildiği için şema burada durur.
const baseSchema = z.object({
  customer_id: z.string('Müşteri seçilmeli.').uuid('Müşteri seçilmeli.'),
  period_month: z.string('Dönem (ay) zorunlu.').trim().regex(/^\d{4}-\d{2}(-\d{2})?$/, 'Dönem (ay) geçersiz.'),
  currency: z.enum(SERVICE_CURRENCIES, 'Para birimi geçersiz.'),
  invoice_date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fatura tarihi geçersiz.').nullish(),
  invoice_no: z.string().trim().max(60, 'Fatura no en fazla 60 karakter olabilir.').nullish(),
  // Sözleşme (057): başlangıç boşsa dönem ayı; bitiş boşsa sözleşme devam ediyor.
  contract_start_date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Sözleşme başlangıcı geçersiz.').nullish().or(z.literal('')),
  contract_end_date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Sözleşme bitişi geçersiz.').nullish().or(z.literal('')),
  owner_name: z.string().trim().max(120, 'Sorumlu adı en fazla 120 karakter olabilir.').nullish(),
  note: z.string().trim().max(1000, 'Not en fazla 1000 karakter olabilir.').nullish(),
  lines: z.array(z.object({
    service_key: z.string('Hizmet seçilmeli.').trim().min(1, 'Hizmet seçilmeli.').max(120, 'Hizmet anahtarı çok uzun.'),
    quantity: z.number('Adet sayı olmalı.').int('Adet tam sayı olmalı.').min(1, 'Adet en az 1 olmalı.').max(100000, 'Adet en fazla 100.000 olabilir.'),
    unit_price: z.number('Birim fiyat sayı olmalı.').min(0, 'Birim fiyat negatif olamaz.').max(1_000_000_000, 'Birim fiyat çok yüksek.'),
  })).min(1, 'En az bir kalem girilmeli.').max(100, 'En fazla 100 kalem girilebilir.'),
  // KasaPOS kalemi varsa firmanın aktif satış kasası (musteriler.aktif_satis_kasasi, 040).
  // Gönderilmezse dokunulmaz; null = temizle. KasaPOS Entegrasyon Raporu buradan okur.
  aktif_satis_kasasi: z.number('Aktif kasa sayısı sayı olmalı.').int('Aktif kasa sayısı tam sayı olmalı.').min(0, 'Aktif kasa sayısı negatif olamaz.').max(100000, 'Aktif kasa sayısı en fazla 100.000 olabilir.').nullish(),
});

const contractRangeOk = (v: { contract_start_date?: string | null; contract_end_date?: string | null }) =>
  !v.contract_start_date || !v.contract_end_date || v.contract_end_date >= v.contract_start_date;
const contractRangeIssue = { message: 'Sözleşme bitişi başlangıçtan önce olamaz.', path: ['contract_end_date'] };

export const serviceInvoiceSchema = baseSchema.refine(contractRangeOk, contractRangeIssue);

export const serviceInvoiceUpdateSchema = baseSchema
  .partial({ customer_id: true })
  .extend({ id: z.string('Fatura seçilmeli.').uuid('Fatura seçilmeli.') })
  .refine(contractRangeOk, contractRangeIssue);
