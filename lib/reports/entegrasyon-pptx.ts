// KasaPOS Entegrasyon Raporu sunumu (EFT-POS / 507 kırılımlı).
// Pure (no DB, no 'server-only'): takes the same rows the report screen shows
// (buildEntegrasyonRaporu) so the deck and the screen never disagree.
// Drawing follows the Takip Listesi deck: positioned text boxes on the empty template.

import JSZip from 'jszip';
import { duplicateSlideAfter, formatNumber, makeTextBox, pruneOrphanParts, removeSlide, sanitizePresentationPackage, truncate } from '@/lib/pptx/ooxml';
import type { EntegrasyonRaporuRow } from '@/lib/reports/entegrasyon-raporu';

const W = 12192000;
const H = 6858000;
const M = 457200;
const CW = W - 2 * M;
const C = {
  navy: '1E2761', navySoft: 'CADCFC', card: 'F4F6FA', cardLine: 'E2E8F0', label: '2D3748', sub: '5A6B7B',
  white: 'FFFFFF', text: '1F2937', line: 'E2E8F0', alt: 'F8FAFC', green: '15803D', greenBg: 'DCFCE7',
};

export const POS_GROUPS = [
  { key: 'vuk507', label: '507', fill: 'EDE9FE', color: '5B21B6' },
  { key: 'eft_pos', label: 'EFT-POS', fill: 'DBEAFE', color: '1E40AF' },
  { key: 'both', label: 'EFT-POS + 507', fill: 'DCFCE7', color: '166534' },
  { key: 'none', label: 'Seçilmedi', fill: 'F1F5F9', color: '475569' },
] as const;

export const ROWS_PER_SLIDE = 18;
const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];

type Draw = (startId: number) => { xml: string; nextId: number };

function groupKey(row: EntegrasyonRaporuRow) {
  return row.posTeblig ?? 'none';
}

function phaseBucket(no: number | null) {
  if (no == null) return 'Faz yok';
  if (no <= 3) return 'Faz 1-3 · Başlangıç';
  if (no <= 6) return 'Faz 4-6 · Geliştirme';
  if (no <= 9) return 'Faz 7-9 · Test / Pilot';
  if (no <= 15) return 'Faz 10-15 · Sertifikasyon';
  return 'Faz 16+ · Yaygınlaştırma';
}
const BUCKETS = ['Faz 1-3 · Başlangıç', 'Faz 4-6 · Geliştirme', 'Faz 7-9 · Test / Pilot', 'Faz 10-15 · Sertifikasyon', 'Faz 16+ · Yaygınlaştırma', 'Faz yok'];

function header(parts: string[], id: number, title: string, subtitle: string) {
  parts.push(makeTextBox(id++, `Bg_${id}`, 0, 0, W, H, '', { fontSize: 1, color: C.white, fill: C.white, line: C.white, marginLeft: 0, marginRight: 0 }));
  parts.push(makeTextBox(id++, `Bar_${id}`, 0, 0, W, 914400, '', { fontSize: 1, color: C.navy, fill: C.navy, line: C.navy, marginLeft: 0, marginRight: 0 }));
  parts.push(makeTextBox(id++, `Title_${id}`, M, 91440, CW, 457200, title, { fontSize: 2200, bold: true, color: C.white, marginLeft: 0, marginRight: 0 }));
  parts.push(makeTextBox(id++, `Sub_${id}`, M, 530352, CW, 292608, subtitle, { fontSize: 1200, color: C.navySoft, marginLeft: 0, marginRight: 0 }));
  return id;
}

function table(parts: string[], id: number, top: number, cols: Array<{ header: string; width: number; align?: 'l' | 'ctr' | 'r' }>, rows: Array<Array<{ text: string; bold?: boolean; color?: string; fill?: string }>>, rowH = 230000) {
  let x = M;
  cols.forEach((col, i) => {
    parts.push(makeTextBox(id++, `Th_${id}_${i}`, x, top, col.width, 300000, col.header, { fontSize: 950, bold: true, color: C.white, fill: C.navy, line: C.navy, align: col.align ?? 'l', marginLeft: 50000, marginRight: 50000 }));
    x += col.width;
  });
  rows.forEach((row, r) => {
    let cx = M;
    const y = top + 300000 + r * rowH;
    row.forEach((cell, i) => {
      const col = cols[i];
      parts.push(makeTextBox(id++, `Td_${id}_${r}_${i}`, cx, y, col.width, rowH, cell.text, {
        fontSize: 850, bold: cell.bold, color: cell.color ?? C.text, align: col.align ?? 'l',
        fill: cell.fill ?? (r % 2 === 0 ? C.white : C.alt), line: C.line, marginLeft: 50000, marginRight: 50000,
      }));
      cx += col.width;
    });
  });
  return id;
}

export function entegrasyonSubtitle(today: Date, scope: string) {
  return `Güncel durum: ${today.getDate()} ${MONTHS[today.getMonth()]} ${today.getFullYear()}${scope ? ` · ${scope}` : ''}`;
}

export function buildEntegrasyonSlides(rows: EntegrasyonRaporuRow[], options: { today: Date; scope: string; pos?: string }): Draw[] {
  const { today, scope } = options;
  const groups = POS_GROUPS.filter((g) => !options.pos || g.key === options.pos);
  const sub = entegrasyonSubtitle(today, scope);
  const slides: Draw[] = [];

  // 1) Summary: one card per EFT-POS / 507 group + phase distribution table.
  slides.push((startId) => {
    const parts: string[] = [];
    let id = header(parts, startId, 'KASAPOS ENTEGRASYON DURUMU — EFT-POS / 507', sub);
    const cardW = Math.floor((CW - (groups.length - 1) * 137160) / Math.max(groups.length, 1));
    groups.forEach((g, i) => {
      const list = rows.filter((r) => groupKey(r) === g.key);
      const done = list.filter((r) => r.entegrasyonTamamlandi).length;
      const x = M + i * (cardW + 137160);
      parts.push(makeTextBox(id++, `Card_${id}`, x, 1024128, cardW, 960000, '', { fontSize: 1, color: g.fill, fill: g.fill, line: C.cardLine, marginLeft: 0, marginRight: 0 }));
      parts.push(makeTextBox(id++, `CardLabel_${id}`, x + 137160, 1070000, cardW - 274320, 230000, g.label, { fontSize: 1200, bold: true, color: g.color, marginLeft: 0, marginRight: 0 }));
      parts.push(makeTextBox(id++, `CardValue_${id}`, x + 137160, 1300000, cardW - 274320, 400000, `${formatNumber(list.length)} firma`, { fontSize: 2400, bold: true, color: C.navy, marginLeft: 0, marginRight: 0 }));
      parts.push(makeTextBox(id++, `CardSub_${id}`, x + 137160, 1720000, cardW - 274320, 220000, `✓ ${formatNumber(done)} tamamlandı · ${formatNumber(list.length - done)} devam ediyor`, { fontSize: 1000, color: C.sub, marginLeft: 0, marginRight: 0 }));
    });

    const firstW = 3400000;
    const restW = Math.floor((CW - firstW) / (groups.length + 1));
    const cols = [{ header: 'Faz aşaması', width: firstW }, ...groups.map((g) => ({ header: g.label, width: restW, align: 'ctr' as const })), { header: 'Toplam', width: restW, align: 'ctr' as const }];
    const tableRows = BUCKETS.map((b) => {
      const inBucket = rows.filter((r) => phaseBucket(r.aktifFazNo) === b);
      const cells = groups.map((g) => {
        const n = inBucket.filter((r) => groupKey(r) === g.key).length;
        return { text: n ? formatNumber(n) : '—' };
      });
      const total = inBucket.filter((r) => groups.some((g) => g.key === groupKey(r))).length;
      return [{ text: b, bold: true }, ...cells, { text: total ? formatNumber(total) : '—', bold: true }];
    }).filter((r) => r[r.length - 1].text !== '—');
    const doneRow = [{ text: 'Entegrasyonu tamamlanan', bold: true, color: C.green, fill: C.greenBg },
      ...groups.map((g) => ({ text: formatNumber(rows.filter((r) => groupKey(r) === g.key && r.entegrasyonTamamlandi).length), bold: true, color: C.green, fill: C.greenBg })),
      { text: formatNumber(rows.filter((r) => groups.some((g) => g.key === groupKey(r)) && r.entegrasyonTamamlandi).length), bold: true, color: C.green, fill: C.greenBg }];
    id = table(parts, id, 2250000, cols, [...tableRows, doneRow], 300000);
    return { xml: parts.join(''), nextId: id };
  });

  // 2) Detail slides per group: completed first, then by phase desc.
  const detailCols = [
    { header: 'Firma', width: 2300000 },
    { header: 'Model', width: 1500000 },
    { header: 'İş Kolu', width: 800000 },
    { header: 'Aktif Faz', width: 2400000 },
    { header: 'Durum', width: 1000000, align: 'ctr' as const },
    { header: 'Son Not', width: CW - 8000000 },
  ];
  for (const g of groups) {
    const list = rows
      .filter((r) => groupKey(r) === g.key)
      .sort((a, b) => Number(b.entegrasyonTamamlandi) - Number(a.entegrasyonTamamlandi) || (b.aktifFazNo ?? -1) - (a.aktifFazNo ?? -1) || a.musteri.localeCompare(b.musteri, 'tr'));
    if (!list.length) continue;
    const pages = Math.ceil(list.length / ROWS_PER_SLIDE);
    for (let p = 0; p < pages; p += 1) {
      const chunk = list.slice(p * ROWS_PER_SLIDE, (p + 1) * ROWS_PER_SLIDE);
      slides.push((startId) => {
        const parts: string[] = [];
        const done = list.filter((r) => r.entegrasyonTamamlandi).length;
        let id = header(parts, startId, `${g.label.toLocaleUpperCase('tr-TR')} FİRMALARI — ENTEGRASYON DURUMU`, `${sub} · ${formatNumber(list.length)} firma, ${formatNumber(done)} tamamlandı${pages > 1 ? ` · sayfa ${p + 1} / ${pages}` : ''}`);
        id = table(parts, id, 1050000, detailCols, chunk.map((r) => {
          const fill = r.entegrasyonTamamlandi ? C.greenBg : undefined;
          return [
            { text: truncate(r.musteri, 28), bold: true, fill },
            { text: truncate(r.entegrasyonModeli, 18), fill },
            { text: r.isKolu ?? '—', fill },
            { text: r.aktifFazNo != null ? truncate(`Faz ${r.aktifFazNo}${r.aktifFazAdi ? ` — ${r.aktifFazAdi}` : ''}`, 30) : '—', fill },
            { text: r.entegrasyonTamamlandi ? 'Tamamlandı' : 'Devam', bold: r.entegrasyonTamamlandi, color: r.entegrasyonTamamlandi ? C.green : C.text, fill },
            { text: truncate(r.sonNot ?? '—', 48), fill },
          ];
        }), 290000);
        return { xml: parts.join(''), nextId: id };
      });
    }
  }
  return slides;
}

/** Same packaging approach as the Takip Listesi deck (fresh copy of the empty template slide per slide). */
export async function assembleDeck(templateBuffer: Buffer | Uint8Array, slides: Draw[]): Promise<Buffer> {
  if (!slides.length) throw new Error('Sunum için slayt bulunamadı.');
  const zip = await JSZip.loadAsync(templateBuffer);
  const originalSlideNos = Object.keys(zip.files)
    .map((name) => name.match(/^ppt\/slides\/slide(\d+)\.xml$/))
    .filter((m): m is RegExpMatchArray => m != null)
    .map((m) => Number(m[1]))
    .sort((a, b) => a - b);
  if (!originalSlideNos.length) throw new Error('PPTX şablonunda slayt bulunamadı.');
  const baseSlideNo = originalSlideNos[0];
  let nextId = 900;
  for (let index = slides.length - 1; index >= 0; index -= 1) {
    const slideNo = await duplicateSlideAfter(zip, baseSlideNo);
    if (slideNo == null) throw new Error('PPTX slaydı çoğaltılamadı.');
    const fileName = `ppt/slides/slide${slideNo}.xml`;
    const file = zip.file(fileName);
    if (!file) throw new Error(`PPTX slaydı bulunamadı: ${fileName}`);
    const drawn = slides[index](nextId);
    nextId = drawn.nextId;
    const original = await file.async('string');
    const xml = original.replace(
      /(<p:spTree>[\s\S]*?(?:<p:grpSpPr\s*\/>|<\/p:grpSpPr>))[\s\S]*?(<\/p:spTree>)/,
      (_m, head: string, tail: string) => `${head}${drawn.xml}${tail}`,
    );
    if (xml === original) throw new Error('PPTX slayt gövdesi (spTree) bulunamadı.');
    zip.file(fileName, xml);
  }
  for (const slideNo of originalSlideNos) await removeSlide(zip, slideNo);
  await sanitizePresentationPackage(zip);
  await pruneOrphanParts(zip);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
