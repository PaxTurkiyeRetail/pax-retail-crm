// Entegrasyon durumu — yönetici sorusu: "canlıya çıktı mı, test satışı yapıldı mı, entegrasyon tamamlandı mı?"
// Tek kaynak: entegrasyon hattı fazı. Faturalı cihaz yalnız bilgi sütunu, durumu değiştirmez.
// İş ortağı fazları: 1-6 geliştirme, 7 SIT, 8+ uçtan uca test / pilot (test satışı yapıldı),
// 10 entegrasyon tamamlandı, 11+ yaygınlaştırma (canlı). Son müşteri: 1-12 satış / POC hazırlığı,
// 13+ uçtan uca test (test satışı yapıldı), 24+ rollout (canlı).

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

export function computeDurum({ isOrtagi, fazNo, tamamlandiFlag }: DurumInput): DurumResult {
  const f = fazNo ?? 0;
  let durum: DurumKey;
  if (isOrtagi) {
    durum = f >= 11 ? 'canli' : f >= 10 ? 'tamamlandi' : f >= 8 ? 'pilot' : f >= 7 ? 'test' : f >= 1 ? 'gelistirme' : 'baslamadi';
  } else {
    durum = f >= 24 ? 'canli' : f >= 13 ? 'pilot' : f >= 1 ? 'gelistirme' : 'baslamadi';
  }
  // Faturalı cihaz durumu değiştirmez: durum yalnız entegrasyon fazından gelir (faz girilmemişse boş kalır).
  const canli = durum === 'canli';
  const tamamlandi = tamamlandiFlag || canli || durum === 'tamamlandi';
  const testSatisi = tamamlandi || durum === 'pilot';
  return { durum, testSatisi, tamamlandi, canli };
}
