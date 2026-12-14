export const HAVUZ_ACCOUNT_NAME = 'Havuz Account';
/** Müşteri adı ve aktivite notu üst sınırları (API ve formlar aynı değeri kullanır). */
export const CUSTOMER_NAME_MAX = 200;
export const ACTIVITY_NOTE_MAX = 4000;

// Eski PostgreSQL enum kolonuna çift yazım için teknik uyumluluk listesi.
// Kullanıcıya sunulan/izin verilen değerler system_parameters kaynağından gelir.
export const LEGACY_INTEGRATION_ENUM_VALUES = ['A2A', 'D2D', 'D2D+A2A'] as const;

// Ad karşılaştırma anahtarı için tek kaynak: normalizeName (lib/reports/live-board-shared).
function trimText(value: unknown) {
  return String(value ?? '').trim();
}

export function isHavuzAccount(value: unknown) {
  return trimText(value).localeCompare(HAVUZ_ACCOUNT_NAME, 'tr', { sensitivity: 'base' }) === 0;
}
