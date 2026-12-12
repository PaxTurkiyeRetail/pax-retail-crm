import { describe, expect, it } from 'vitest';
import { customerNameKey, similarCustomerNames } from './customer-name';

describe('customerNameKey', () => {
  it('matches Turkish case and punctuation/space variants', () => {
    expect(customerNameKey('İMZA BARKOD (MİZAN YAZILIM)')).toBe(customerNameKey('imza barkod(mizan yazılım)'));
  });
  it('distinguishes different company names', () => {
    expect(customerNameKey('İMZA')).not.toBe(customerNameKey('İMZA BARKOD'));
  });
  it('treats trailing company suffixes as the same firm', () => {
    expect(customerNameKey('OMNİPOS YAZILIM')).toBe(customerNameKey('OMNİPOS'));
    expect(customerNameKey('Birikim Bilgisayar Ltd. Şti.')).toBe(customerNameKey('BİRİKİM'));
    expect(customerNameKey('YAZILIM')).toBe('YAZILIM');
  });
  it('finds typo-level similar names but not exact or unrelated ones', () => {
    const list = ['BİRİKİM BİLGİSAYAR', 'OMNİPOS', 'KİĞILI', 'MİGROS'];
    expect(similarCustomerNames('BİRİKİM BİLGİSİYAR', list)).toEqual(['BİRİKİM BİLGİSAYAR']);
    expect(similarCustomerNames('OMNIPOS', list)).toEqual([]);
    expect(similarCustomerNames('MAPFRE', list)).toEqual([]);
  });
  it('uses the same Turkish transliteration as account assignment', () => {
    expect(customerNameKey('Çağdaş Öğün İŞİ')).toBe(customerNameKey('CAGDAS OGUN ISI'));
  });
});
