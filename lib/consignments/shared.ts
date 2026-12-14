// Konsinye cihaz takibi (063) — istemci ve sunucu ortak tip/hesapları.

export type ConsignmentStatus = 'active' | 'returned' | 'sold';

export const CONSIGNMENT_STATUS_LABEL: Record<ConsignmentStatus, string> = {
  active: 'Müşteride',
  returned: 'İade Alındı',
  sold: 'Satışa Döndü',
};

export type ConsignmentRow = {
  id: string;
  customer_id: string;
  musteri: string;
  sorumlu: string | null;
  model: string;
  serial_no: string | null;
  consignment_date: string; // YYYY-MM-DD
  duration_days: number;
  due_date: string; // YYYY-MM-DD
  contact_name: string | null;
  contact_gsm: string | null;
  status: ConsignmentStatus;
  closed_date: string | null;
  note: string | null;
  created_by_name: string | null;
};

const DAY_MS = 86_400_000;

export function addDays(dayKey: string, days: number): string {
  const date = new Date(`${dayKey}T00:00:00Z`);
  return new Date(date.getTime() + days * DAY_MS).toISOString().slice(0, 10);
}

/** Bitişe kalan gün (negatif = süresi geçmiş). */
export function daysLeft(dueDate: string, todayKey: string): number {
  return Math.round((Date.parse(`${dueDate}T00:00:00Z`) - Date.parse(`${todayKey}T00:00:00Z`)) / DAY_MS);
}

export type DueState = 'overdue' | 'soon' | 'ok' | 'closed';

/** Müşterideki cihaz: süresi geçti / 15 gün içinde doluyor / normal. Kapanmış kayıt: closed. */
export function dueState(row: Pick<ConsignmentRow, 'status' | 'due_date'>, todayKey: string): DueState {
  if (row.status !== 'active') return 'closed';
  const left = daysLeft(row.due_date, todayKey);
  if (left < 0) return 'overdue';
  if (left <= 15) return 'soon';
  return 'ok';
}

/** Toplu girişte seri no listesi: satır, virgül, noktalı virgül, boşluk veya tab ile ayrılmış; boşlar ve tekrarlar atılır. */
export function parseSerials(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split(/[\s,;]+/)) {
    const serial = raw.trim();
    const key = serial.toUpperCase();
    if (!serial || seen.has(key)) continue;
    seen.add(key);
    out.push(serial);
  }
  return out;
}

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

export type GroupCount = { key: string; label: string; active: number; overdue: number };

/** Müşteri veya model bazında aktif (müşterideki) cihaz adedi ve süresi geçenler. */
export function groupActive(rows: ConsignmentRow[], by: 'customer' | 'model', todayKey: string): GroupCount[] {
  const map = new Map<string, GroupCount>();
  for (const row of rows) {
    if (row.status !== 'active') continue;
    const key = by === 'customer' ? row.customer_id : row.model.trim().toUpperCase();
    const label = by === 'customer' ? row.musteri : row.model.trim();
    const cur = map.get(key) ?? { key, label, active: 0, overdue: 0 };
    cur.active += 1;
    if (dueState(row, todayKey) === 'overdue') cur.overdue += 1;
    map.set(key, cur);
  }
  return [...map.values()].sort((a, b) => b.active - a.active || a.label.localeCompare(b.label, 'tr'));
}
