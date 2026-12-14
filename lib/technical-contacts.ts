import { z } from 'zod';
import type { AllowedUser, OwnedResource } from '@/lib/authz';
import { isResourceOwner } from '@/lib/resource-ownership';
import { userHasPermission } from '@/lib/permissions';
import { formatGsm, phoneNumberError } from '@/lib/phone';

export const TECHNICAL_CONTACT_LIMITS = { full_name: 160, email: 254, title: 120, phone: 40 } as const;

/** Telefon boş olabilir; doluysa 0 ile başlayan 11 hane (0xxx xxx xx xx). */
export const technicalContactPhoneError = phoneNumberError;

/** Yeni/değişen telefonu doğrular ve 0555 123 45 67 biçimine getirir; hata mesajını döner. */
export function normalizeTechnicalContactPhone(text: string | null | undefined): { value: string | null; error: string | null } {
  const raw = String(text ?? '').trim();
  const error = phoneNumberError(raw);
  return { value: error || !raw ? null : formatGsm(raw), error };
}

const optionalText = (max: number, label: string) => z.string().trim().max(max, `${label} en fazla ${max} karakter olabilir.`).nullable().transform(v => v || null);
export const technicalContactFields = z.object({
  full_name: z.string('Ad Soyad zorunlu.').trim().min(1, 'Ad Soyad zorunlu.').max(TECHNICAL_CONTACT_LIMITS.full_name, `Ad Soyad en fazla ${TECHNICAL_CONTACT_LIMITS.full_name} karakter olabilir.`),
  // Biçim kontrolü route'ta: PATCH'te kayıtlı (eski) numara değişmeden gelirse reddedilmez.
  phone: z.string().trim().max(TECHNICAL_CONTACT_LIMITS.phone, 'Telefon numarası çok uzun.').nullable().transform(v => v || null),
  email: z.string().trim().pipe(z.union([z.literal(''), z.email('Geçerli bir e-posta adresi girin.').max(TECHNICAL_CONTACT_LIMITS.email, 'E-posta adresi çok uzun.')])).nullable().transform(v => v ? v.toLowerCase() : null),
  title: optionalText(TECHNICAL_CONTACT_LIMITS.title, 'Unvan'),
});
const customerId = z.uuid('Geçersiz firma kimliği.');
export const createTechnicalContactSchema = technicalContactFields.extend({ customer_id: customerId });
export const updateTechnicalContactSchema = technicalContactFields.partial().extend({
  id: z.uuid('Geçersiz teknik yetkili kimliği.'), customer_id: customerId,
  expected_version: z.number('Kayıt sürümü eksik. Listeyi yenileyin.').int().positive(), is_active: z.boolean().optional(),
}).refine(v => ['full_name', 'phone', 'email', 'title', 'is_active'].some(k => k in v), 'Güncellenecek alan yok.');

export type TechnicalContact = {
  id: string; customer_id: string; full_name: string; phone: string | null;
  email: string | null; title: string | null; is_active: boolean; version: number;
};

export function canReadTechnicalContacts(user: AllowedUser, customer: OwnedResource) {
  const owner = isResourceOwner(user, customer);
  return (userHasPermission(user, 'customer.read') && (userHasPermission(user, 'customer.read.any') || owner))
    || ((userHasPermission(user, 'activity.create') || userHasPermission(user, 'activity.read'))
      && (userHasPermission(user, 'activity.read.any') || owner));
}

export function canManageTechnicalContacts(user: AllowedUser, customer: OwnedResource) {
  return canReadTechnicalContacts(user, customer) && (userHasPermission(user, 'customer.update.any')
    || (userHasPermission(user, 'customer.update.own') && isResourceOwner(user, customer)));
}
