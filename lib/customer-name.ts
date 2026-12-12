// Firma adının sonundaki şirket eklerini yok say: "OMNİPOS" ile "OMNİPOS YAZILIM" aynı firma sayılır.
const COMPANY_SUFFIXES = new Set([
  'YAZILIM', 'BILISIM', 'BILGISAYAR', 'TEKNOLOJI', 'TEKNOLOJILERI', 'ELEKTRONIK',
  'AS', 'A', 'S', 'LTD', 'STI', 'SIRKETI', 'TIC', 'TICARET', 'SAN', 'SANAYI', 'VE',
]);

function baseKey(name: string): string {
  return name.normalize('NFC')
    .replace(/[iıİşŞğĞüÜöÖçÇ]/g, (letter) => ({ i: 'I', ı: 'I', İ: 'I', ş: 's', Ş: 'S', ğ: 'g', Ğ: 'G', ü: 'u', Ü: 'U', ö: 'o', Ö: 'O', ç: 'c', Ç: 'C' })[letter]!)
    .replace(/[a-z]/g, (letter) => letter.toUpperCase());
}

export function customerNameKey(name: string): string {
  const upper = baseKey(name);
  const full = upper.replace(/[^A-Z0-9]/g, '');
  const words = upper.split(/[^A-Z0-9]+/).filter(Boolean);
  while (words.length > 1 && COMPANY_SUFFIXES.has(words[words.length - 1])) words.pop();
  const stripped = words.join('');
  return stripped || full;
}

function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

/** Yazım hatalı olası aynı firmalar ("BİLGİSİYAR" ~ "BİLGİSAYAR"). Birebir aynı ad burada dönmez. */
export function similarCustomerNames(name: string, existing: readonly string[], limit = 5): string[] {
  const fullKey = (value: string) => baseKey(value).replace(/[^A-Z0-9]/g, '');
  const near = (a: string, b: string) => {
    // Kısa adlarda tek harf farkı çoğu zaman farklı firmadır (TOYA/TOYPA, AKER/EKER).
    if (a.length < 7) return false;
    const max = a.length >= 12 ? 2 : 1;
    return Math.abs(a.length - b.length) <= max && editDistance(a, b) <= max;
  };
  const key = customerNameKey(name);
  const full = fullKey(name);
  return existing
    .filter((other) => {
      const otherKey = customerNameKey(other);
      if (!otherKey || otherKey === key) return false; // birebir aynı: ayrı kontrol engeller
      return near(key, otherKey) || near(full, fullKey(other));
    })
    .slice(0, limit);
}
