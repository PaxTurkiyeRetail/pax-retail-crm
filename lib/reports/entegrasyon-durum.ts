// Entegrasyon durumu — yönetici sorusu: "canlıya çıktı mı, test satışı yapıldı mı, entegrasyon tamamlandı mı?"
// Tek kaynak: aktif faz (crm_entegrasyon_durumu) + KasaPOS hizmet faturası (faturalı cihaz = sahada canlı satış).
// İş ortağı fazları: 1-6 geliştirme, 7-8 SIT / uçtan uca test, 9 kontrollü pilot (test satışı),
// 10 entegrasyon tamamlandı, 11+ yaygınlaştırma (canlı). Son müşteri: 1-12 satış / POC hazırlığı,
// 13 uçtan uca test, 14-23 sözleşme → kurulum → eğitim, 24+ rollout (canlı).

export const DURUM_STAGES = [
  { key: 'baslamadi', label: 'Başlamadı' },
  { key: 'gelistirme', label: 'Geliştirme' },
  { key: 'test', label: 'Test' },
  { key: 'pilot', label: 'Test Satışı / Pilot' },
  { key: 'tamamlandi', label: 'Entegrasyon Tamamlandı' },
  { key: 'canli', label: 'Canlıda' },
] as const;

export type DurumKey = (typeof DURUM_STAGES)[number]['key'];

export type DurumInput = {
  isOrtagi: boolean;
  fazNo: number | null;
  tamamlandiFlag: boolean;
  faturaliCihaz: number;
};

export type DurumResult = {
  durum: DurumKey;
  testSatisi: boolean;
  tamamlandi: boolean;
  canli: boolean;
};

export function durumLabel(key: DurumKey) {
  return DURUM_STAGES.find((s) => s.key === key)?.label ?? key;
}

export function computeDurum({ isOrtagi, fazNo, tamamlandiFlag, faturaliCihaz }: DurumInput): DurumResult {
  const faturali = faturaliCihaz > 0;
  const f = fazNo ?? 0;
  let durum: DurumKey;
  if (isOrtagi) {
    durum = f >= 11 ? 'canli' : f >= 10 ? 'tamamlandi' : f >= 9 ? 'pilot' : f >= 7 ? 'test' : f >= 1 ? 'gelistirme' : 'baslamadi';
  } else {
    durum = f >= 24 ? 'canli' : f >= 14 ? 'pilot' : f >= 13 ? 'test' : f >= 1 ? 'gelistirme' : 'baslamadi';
  }
  if (faturali) durum = 'canli';
  const canli = durum === 'canli';
  const tamamlandi = tamamlandiFlag || canli || durum === 'tamamlandi';
  const testSatisi = tamamlandi || durum === 'pilot';
  return { durum, testSatisi, tamamlandi, canli };
}
