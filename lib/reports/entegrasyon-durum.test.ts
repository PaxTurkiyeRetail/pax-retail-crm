import { describe, expect, it } from 'vitest';
import { computeDurum } from './entegrasyon-durum';

describe('computeDurum', () => {
  it('iş ortağı fazlarını aşamaya çevirir', () => {
    const io = (fazNo: number | null) => computeDurum({ isOrtagi: true, fazNo, tamamlandiFlag: (fazNo ?? 0) >= 10, faturaliCihaz: 0 });
    expect(io(null).durum).toBe('baslamadi');
    expect(io(5).durum).toBe('gelistirme');
    expect(io(7).durum).toBe('test');
    expect(io(8)).toEqual({ durum: 'pilot', testSatisi: true, tamamlandi: false, canli: false });
    expect(io(9)).toEqual({ durum: 'pilot', testSatisi: true, tamamlandi: false, canli: false });
    expect(io(10)).toEqual({ durum: 'tamamlandi', testSatisi: true, tamamlandi: true, canli: false });
    expect(io(12).canli).toBe(true);
  });

  it('son müşteri fazlarını aşamaya çevirir', () => {
    const m = (fazNo: number) => computeDurum({ isOrtagi: false, fazNo, tamamlandiFlag: fazNo >= 24, faturaliCihaz: 0 });
    expect(m(12).durum).toBe('gelistirme');
    expect(m(13).testSatisi).toBe(true);
    expect(m(16).durum).toBe('pilot');
    expect(m(24)).toEqual({ durum: 'canli', testSatisi: true, tamamlandi: true, canli: true });
  });

  it('faturalı cihaz durumu değiştirmez; faz yoksa boş kalır', () => {
    expect(computeDurum({ isOrtagi: true, fazNo: null, tamamlandiFlag: false, faturaliCihaz: 302 }))
      .toEqual({ durum: 'baslamadi', testSatisi: false, tamamlandi: false, canli: false });
  });
});
