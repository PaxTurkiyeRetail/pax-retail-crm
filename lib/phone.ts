/**
 * GSM yalnız rakam, her zaman 0 ile başlar, en çok 11 hane (0 5xx xxx xx xx).
 * "+90 555…", "90555…", "555…" → "0555…". Kullanıcı 0 yazmak zorunda değil.
 */
export const GSM_MAX_DIGITS = 11;
export function gsmDigits(text: string): string {
  let d = String(text ?? '').replace(/\D/g, '');
  if (d.startsWith('90') && d.length > 10) d = d.slice(2);
  if (d && !d.startsWith('0')) d = `0${d}`;
  return d.slice(0, GSM_MAX_DIGITS);
}

/** "05551234567" → "0555 123 45 67" (eksik hanede olduğu kadar). */
export function formatGsm(text: string | null | undefined): string {
  const d = gsmDigits(text ?? '');
  return [d.slice(0, 4), d.slice(4, 7), d.slice(7, 9), d.slice(9, 11)].filter(Boolean).join(' ');
}

/** Geçerli GSM: normalize edilince tam 05xx xxx xx xx. */
export function isValidGsm(text: string): boolean {
  return /^05\d{9}$/.test(gsmDigits(text));
}

/** Opsiyonel telefon: boşsa null; doluysa 0 ile başlayan 11 hane olmalı (sabit hat da olur). */
export function phoneNumberError(text: string | null | undefined): string | null {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  if (!/^[+\d\s().-]*$/.test(raw)) return 'Telefon yalnız rakam içermelidir.';
  return gsmDigits(raw).length === GSM_MAX_DIGITS ? null : 'Telefon 11 haneli olmalıdır (örn. 0555 123 45 67).';
}
