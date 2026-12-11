import fs from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { assembleDeck, buildEntegrasyonSlides, ROWS_PER_SLIDE } from '@/lib/reports/entegrasyon-pptx';

function row(i: number, posTeblig: string | null, done = false) {
  return {
    customerId: String(i), musteri: `Firma ${i}`, isKolu: 'Retail', mevcutPosSayisi: null,
    entegrasyonModeli: 'İş Ortağı', aktifFazNo: (i % 12) + 1, aktifFazAdi: 'Test', entegrasyonTamamlandi: done,
    sonNot: 'not & <özel>', sonEventTarihi: null, posTeblig, accountManager: 'Ali Veli', inIntegration: true,
    faturaliCihaz: done ? 5 : 0, sonFaturaAyi: done ? '2026-11' : null,
    durum: (done ? 'canli' : 'gelistirme') as 'canli' | 'gelistirme', testSatisi: done, canli: done,
  };
}

describe('entegrasyon pptx', () => {
  const rows = [
    ...Array.from({ length: ROWS_PER_SLIDE + 2 }, (_, i) => row(i, 'vuk507', i < 3)),
    row(100, 'eft_pos'), row(101, null),
  ];

  it('builds a summary slide plus paged detail slides per group', () => {
    const slides = buildEntegrasyonSlides(rows, { today: new Date(2026, 11, 11), scope: '' });
    // cover + summary + charts + 507 (2 pages) + EFT-POS + Seçilmedi + closing
    expect(slides).toHaveLength(8);
    expect(buildEntegrasyonSlides(rows, { today: new Date(), scope: '', pos: 'eft_pos' })).toHaveLength(5);
  });

  it('assembles a valid package with escaped text', async () => {
    const template = await fs.readFile(path.join(process.cwd(), 'templates', 'takip-listesi-template.pptx'));
    const slides = buildEntegrasyonSlides(rows, { today: new Date(2026, 11, 11), scope: 'Retail' });
    const brandDir = path.join(process.cwd(), 'templates', 'brand');
    const buffer = await assembleDeck(template, slides, {
      background: await fs.readFile(path.join(brandDir, 'pax-antet-bg.png')),
      logo: await fs.readFile(path.join(brandDir, 'pax-logo.png')),
    });
    const zip = await JSZip.loadAsync(buffer);
    const slideFiles = Object.keys(zip.files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n));
    expect(slideFiles).toHaveLength(slides.length);
    const all = (await Promise.all(slideFiles.map((n) => zip.file(n)!.async('string')))).join('');
    expect(all).toContain('KasaPOS Entegrasyon Durumu');
    expect(all).toContain('not &amp; &lt;özel&gt;');
  });
});
