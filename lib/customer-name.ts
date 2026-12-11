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
