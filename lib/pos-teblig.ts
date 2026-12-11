// Firma bazında EFT-POS / 507 (migration 061). null = seçilmedi.
export const POS_TEBLIG_OPTIONS = [
  { value: 'eft_pos', label: 'EFT-POS' },
  { value: 'vuk507', label: '507' },
  { value: 'both', label: 'EFT-POS + 507' },
] as const;

export type PosTeblig = (typeof POS_TEBLIG_OPTIONS)[number]['value'];

export function posTebligLabel(value: string | null | undefined) {
  return POS_TEBLIG_OPTIONS.find((o) => o.value === value)?.label ?? 'Seçilmedi';
}

export function isPosTeblig(value: unknown): value is PosTeblig {
  return POS_TEBLIG_OPTIONS.some((o) => o.value === value);
}
