import fs from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { assembleDeck, buildEntegrasyonSlides, ROWS_PER_SLIDE } from '@/lib/reports/entegrasyon-pptx';

function row(i: number, posTeblig: string | null, done = false) {
  return {
    customerId: String(i), musteri: `Firma ${i}`, isKolu: 'Retail', mevcutPosSayisi: null,
    entegrasyonModeli: 'İş Ortağı', aktifFazNo: (i % 12) + 1, aktifFazAdi: 'Test', entegrasyonTamamlandi: done,
    sonNot: 'not & <özel>', sonEventTarihi: null, posTeblig, inIntegration: true,
  };
}

describe('entegrasyon pptx', () => {
  const rows = [
    ...Array.from({ length: ROWS_PER_SLIDE + 2 }, (_, i) => row(i, 'vuk507', i < 3)),
    row(100, 'eft_pos'), row(101, null),
  ];

  it('builds a summary slide plus paged detail slides per group', () => {
    const slides = buildEntegrasyonSlides(rows, { today: new Date(2026, 11, 11), scope: '' });
    // summary + 507 (2 pages) + EFT-POS (1) + Seçilmedi (1); empty "both" group skipped
    expect(slides).toHaveLength(5);
    expect(buildEntegrasyonSlides(rows, { today: new Date(), scope: '', pos: 'eft_pos' })).toHaveLength(2);
  });

  it('assembles a valid package with escaped text', async () => {
    const template = await fs.readFile(path.join(process.cwd(), 'templates', 'takip-listesi-template.pptx'));
    const slides = buildEntegrasyonSlides(rows, { today: new Date(2026, 11, 11), scope: 'Retail' });
    const buffer = await assembleDeck(template, slides);
    const zip = await JSZip.loadAsync(buffer);
    const slideFiles = Object.keys(zip.files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n));
    expect(slideFiles).toHaveLength(slides.length);
    const all = (await Promise.all(slideFiles.map((n) => zip.file(n)!.async('string')))).join('');
    expect(all).toContain('KASAPOS ENTEGRASYON DURUMU');
    expect(all).toContain('not &amp; &lt;özel&gt;');
  });
});
