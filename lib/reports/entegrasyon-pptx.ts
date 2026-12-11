// KasaPOS Entegrasyon Raporu sunumu (EFT-POS / 507 kırılımlı), PAX antetli tasarım.
// Pure (no DB, no 'server-only'): takes the same rows the report screen shows
// (buildEntegrasyonRaporu) so the deck and the screen never disagree.
// Brand visuals come from the PAX letterhead (templates/brand): the swoosh and the
// blue arrow are cropped out of the letterhead background via <a:srcRect>, the logo
// is used as-is. Every slide references the same two media parts.

import JSZip from 'jszip';
import { duplicateSlideAfter, formatNumber, makeTextBox, pruneOrphanParts, removeSlide, sanitizePresentationPackage, truncate } from '@/lib/pptx/ooxml';
import type { EntegrasyonRaporuRow } from '@/lib/reports/entegrasyon-raporu';
import { DURUM_STAGES, type DurumKey } from '@/lib/reports/entegrasyon-durum';

const W = 12192000;
const H = 6858000;
const M = 457200;
const CW = W - 2 * M;
const C = {
  navy: '1E2761', blue: '0A6FD6', sky: '29B6F6', grey: '6B7280', light: 'F4F6FA', line: 'E2E8F0',
  white: 'FFFFFF', text: '1F2937', alt: 'F8FAFC', green: '15803D', greenBar: '22C55E', greenBg: 'DCFCE7',
  amber: 'B45309', amberBg: 'FEF3C7', red: 'B91C1C', redBg: 'FEE2E2', track: 'E5E7EB',
};

export const POS_GROUPS = [
  { key: 'vuk507', label: '507', fill: 'EDE9FE', color: '5B21B6' },
  { key: 'eft_pos', label: 'EFT-POS', fill: 'DBEAFE', color: '1E40AF' },
  { key: 'both', label: 'EFT-POS + 507', fill: 'DCFCE7', color: '166534' },
  { key: 'none', label: 'Seçilmedi', fill: 'F1F5F9', color: '475569' },
] as const;

export const ROWS_PER_SLIDE = 14;
export const STALE_DAYS = 30;
const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const FOOTER_ADDRESS = 'PAX Türkiye · Maslak Mh. Meydan Sk. No:5 Kat:11 Spring Giz Plaza 34398 Sarıyer / İstanbul';
const FOOTER_CONTACT = '+90 212 270 89 00 · www.paxturkiye.com';

// Relationship ids every slide gets (added in assembleDeck).
const REL_BG = 'rIdPaxBg';
const REL_LOGO = 'rIdPaxLogo';
const LOGO_RATIO = 102 / 334;
// Crops of the A4 letterhead background (1/1000 percent: l, t, r, b).
const CROP_SWOOSH = { l: 33000, t: 42000, r: 0, b: 8000 };
const CROP_ARROW = { l: 0, t: 22500, r: 97000, b: 73000 };
const SWOOSH_RATIO = (0.67 * 2482) / (0.5 * 3508); // width / height of the cropped swoosh

type Draw = (startId: number) => { xml: string; nextId: number };
type Cell = { text: string; bold?: boolean; color?: string; fill?: string; badge?: { fill: string; color: string } };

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

function daysSince(iso: string | null, today: Date) {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return null;
  return Math.max(0, Math.floor((today.getTime() - t) / 86400000));
}

function pct(part: number, total: number) {
  return total ? Math.round((part / total) * 100) : 0;
}

// --- drawing primitives ------------------------------------------------------

function picture(id: number, rId: string, x: number, y: number, cx: number, cy: number, crop?: { l: number; t: number; r: number; b: number }) {
  const src = crop ? `<a:srcRect l="${crop.l}" t="${crop.t}" r="${crop.r}" b="${crop.b}"/>` : '';
  return `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="Pic_${id}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${rId}"/>${src}<a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="${Math.round(x)}" y="${Math.round(y)}"/><a:ext cx="${Math.round(cx)}" cy="${Math.round(cy)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
}

type BoxOpts = Parameters<typeof makeTextBox>[7] & { round?: boolean | number };
function box(id: number, x: number, y: number, cx: number, cy: number, text: string, opts: BoxOpts = {}) {
  const { round, ...rest } = opts;
  const xml = makeTextBox(id, `Box_${id}`, Math.round(x), Math.round(y), Math.max(1, Math.round(cx)), Math.max(1, Math.round(cy)), text, { marginLeft: 0, marginRight: 0, ...rest });
  return round ? xml.replace('<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>', `<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val ${typeof round === 'number' ? round : 18000}"/></a:avLst></a:prstGeom>`) : xml;
}
function rect(id: number, x: number, y: number, cx: number, cy: number, fill: string, round: boolean | number = false) {
  return box(id, x, y, cx, cy, '', { fontSize: 100, fill, line: fill, round });
}

class Canvas {
  parts: string[] = [];
  constructor(public id: number) {}
  add(fn: (id: number) => string) { this.parts.push(fn(this.id++)); }
  done() { return { xml: this.parts.join(''), nextId: this.id }; }
}

function chrome(c: Canvas, title: string, subtitle: string, page: string) {
  c.add((id) => rect(id, 0, 0, W, H, C.white));
  const sh = 4300000;
  c.add((id) => picture(id, REL_BG, W - sh * SWOOSH_RATIO, H - sh, sh * SWOOSH_RATIO, sh, CROP_SWOOSH));
  c.add((id) => picture(id, REL_BG, 0, 300000, 190000, 400000, CROP_ARROW));
  c.add((id) => box(id, M, 260000, 8600000, 460000, title, { fontSize: 2400, bold: true, color: C.navy }));
  c.add((id) => box(id, M, 720000, 8600000, 280000, subtitle, { fontSize: 1150, color: C.grey }));
  const lw = 1500000;
  c.add((id) => picture(id, REL_LOGO, W - M - lw, 300000, lw, lw * LOGO_RATIO));
  c.add((id) => rect(id, M, 1080000, CW, 12700, C.line));
  c.add((id) => rect(id, M, 1080000, 900000, 12700, C.blue));
  c.add((id) => box(id, M, H - 400000, 8000000, 260000, FOOTER_ADDRESS, { fontSize: 750, color: C.grey }));
  c.add((id) => box(id, W - M - 3600000, H - 400000, 3600000, 260000, `${FOOTER_CONTACT}   ${page}`, { fontSize: 750, color: C.grey, align: 'r' }));
}

function sectionTitle(c: Canvas, x: number, y: number, w: number, text: string) {
  c.add((id) => rect(id, x, y + 50000, 45720, 220000, C.blue));
  c.add((id) => box(id, x + 120000, y, w - 120000, 320000, text, { fontSize: 1400, bold: true, color: C.navy }));
}

function table(c: Canvas, x: number, top: number, cols: Array<{ header: string; width: number; align?: 'l' | 'ctr' | 'r' }>, rows: Cell[][], rowH: number) {
  let cx = x;
  cols.forEach((col) => {
    c.add((id) => box(id, cx, top, col.width, 300000, col.header, { fontSize: 950, bold: true, color: C.white, fill: C.navy, line: C.navy, align: col.align ?? 'l', marginLeft: 70000, marginRight: 70000 }));
    cx += col.width;
  });
  rows.forEach((row, r) => {
    let rx = x;
    const y = top + 300000 + r * rowH;
    row.forEach((cell, i) => {
      const col = cols[i];
      const fill = cell.fill ?? (r % 2 === 0 ? C.white : C.alt);
      if (cell.badge) {
        c.add((id) => rect(id, rx, y, col.width, rowH, fill));
        const bw = Math.min(col.width - 100000, 1000000);
        c.add((id) => box(id, rx + (col.width - bw) / 2, y + 45000, bw, rowH - 90000, cell.text, { fontSize: 800, bold: true, color: cell.badge!.color, fill: cell.badge!.fill, line: cell.badge!.fill, align: 'ctr', round: true }));
      } else {
        c.add((id) => box(id, rx, y, col.width, rowH, cell.text, { fontSize: 850, bold: cell.bold, color: cell.color ?? C.text, align: col.align ?? 'l', fill, marginLeft: 70000, marginRight: 70000 }));
      }
      rx += col.width;
    });
    c.add((id) => rect(id, x, y + rowH - 6350, cx - x, 6350, C.line));
  });
}

const DURUM_BADGE: Record<DurumKey, { text: string; fill: string; color: string }> = {
  canli: { text: '● Canlıda', fill: C.greenBg, color: C.green },
  tamamlandi: { text: '✓ Tamamlandı', fill: C.greenBg, color: C.green },
  pilot: { text: 'Test satışı / Pilot', fill: 'CFFAFE', color: '155E75' },
  test: { text: 'Test', fill: 'E0E7FF', color: '3730A3' },
  gelistirme: { text: 'Geliştirme', fill: C.amberBg, color: C.amber },
  baslamadi: { text: 'Başlamadı', fill: 'F1F5F9', color: '475569' },
};

function statusBadge(r: EntegrasyonRaporuRow): Cell {
  const b = DURUM_BADGE[r.durum];
  return { text: b.text, badge: { fill: b.fill, color: b.color } };
}

const DURUM_ORDER: DurumKey[] = DURUM_STAGES.map((s) => s.key);

export function entegrasyonSubtitle(today: Date, scope: string) {
  return `${today.getDate()} ${MONTHS[today.getMonth()]} ${today.getFullYear()}${scope ? ` · ${scope}` : ''}`;
}

// --- deck --------------------------------------------------------------------

export function buildEntegrasyonSlides(rows: EntegrasyonRaporuRow[], options: { today: Date; scope: string; pos?: string }): Draw[] {
  const { today, scope } = options;
  const groups = POS_GROUPS.filter((g) => !options.pos || g.key === options.pos);
  const inScope = rows.filter((r) => groups.some((g) => g.key === groupKey(r)));
  const dateLine = entegrasyonSubtitle(today, scope);
  const total = inScope.length;
  const done = inScope.filter((r) => r.entegrasyonTamamlandi).length;
  const open = inScope.filter((r) => !r.entegrasyonTamamlandi);
  const stale = open.filter((r) => { const d = daysSince(r.sonEventTarihi, today); return d == null || d >= STALE_DAYS; });
  const bucketCounts = BUCKETS.map((b) => ({ bucket: b, n: open.filter((r) => phaseBucket(r.aktifFazNo) === b).length }));
  const testSatisi = inScope.filter((r) => r.testSatisi).length;
  const canli = inScope.filter((r) => r.canli).length;
  const faturaliCihaz = inScope.reduce((a, r) => a + (r.faturaliCihaz || 0), 0);
  const mevcutPos = inScope.reduce((a, r) => a + (r.mevcutPosSayisi || 0), 0);
  const durumCounts = DURUM_ORDER.map((k) => ({ key: k, n: inScope.filter((r) => r.durum === k).length }));
  const groupStats = groups.map((g) => {
    const list = inScope.filter((r) => groupKey(r) === g.key);
    return { g, list, done: list.filter((r) => r.entegrasyonTamamlandi).length };
  }).filter((s) => s.list.length);

  const slides: Draw[] = [];
  const pageOf = () => slides.length + 1;

  // 1) Cover
  slides.push((startId) => {
    const c = new Canvas(startId);
    c.add((id) => rect(id, 0, 0, W, H, C.white));
    const sh = H;
    c.add((id) => picture(id, REL_BG, W - sh * SWOOSH_RATIO, 0, sh * SWOOSH_RATIO, sh, CROP_SWOOSH));
    const lw = 2600000;
    c.add((id) => picture(id, REL_LOGO, M + 150000, 700000, lw, lw * LOGO_RATIO));
    c.add((id) => picture(id, REL_BG, 0, 2480000, 300000, 640000, CROP_ARROW));
    c.add((id) => box(id, M + 150000, 2380000, 7400000, 800000, 'KasaPOS Entegrasyon Durumu', { fontSize: 4000, bold: true, color: C.navy }));
    c.add((id) => box(id, M + 150000, 3180000, 7400000, 450000, 'EFT-POS / 507 kırılımlı yönetim raporu', { fontSize: 2000, color: C.blue }));
    c.add((id) => rect(id, M + 150000, 3780000, 1200000, 38100, C.sky));
    c.add((id) => box(id, M + 150000, 3900000, 7400000, 350000, dateLine, { fontSize: 1400, color: C.grey }));
    c.add((id) => box(id, M + 150000, 4300000, 7400000, 350000, `${formatNumber(total)} firma · ${formatNumber(testSatisi)} test satışı · ${formatNumber(done)} tamamlandı · ${formatNumber(canli)} canlıda`, { fontSize: 1300, bold: true, color: C.navy }));
    c.add((id) => box(id, M + 150000, H - 520000, 9000000, 260000, FOOTER_ADDRESS, { fontSize: 800, color: C.grey }));
    c.add((id) => box(id, M + 150000, H - 300000, 9000000, 240000, FOOTER_CONTACT, { fontSize: 800, color: C.grey }));
    return c.done();
  });

  // 2) Executive summary: KPI cards + generated highlights
  {
    const page = pageOf();
    slides.push((startId) => {
      const c = new Canvas(startId);
      chrome(c, 'Yönetici Özeti', dateLine, String(page));
      const kpis = [
        { label: 'Yürütülen entegrasyon', value: formatNumber(total), color: C.navy },
        { label: 'Test satışı yapılan', value: formatNumber(testSatisi), color: C.blue },
        { label: 'Entegrasyonu tamamlanan', value: formatNumber(done), color: C.green },
        { label: 'Canlıda', value: formatNumber(canli), color: C.green },
        { label: 'Faturalı cihaz (son ay)', value: formatNumber(faturaliCihaz), color: C.navy },
      ];
      const gap = 182880;
      const cw = (CW - gap * (kpis.length - 1)) / kpis.length;
      kpis.forEach((k, i) => {
        const x = M + i * (cw + gap);
        c.add((id) => box(id, x, 1300000, cw, 1150000, '', { fontSize: 100, fill: C.light, line: C.line, round: true }));
        c.add((id) => rect(id, x + 150000, 1420000, 420000, 36000, k.color));
        c.add((id) => box(id, x + 150000, 1500000, cw - 300000, 560000, k.value, { fontSize: 3400, bold: true, color: k.color }));
        c.add((id) => box(id, x + 150000, 2060000, cw - 300000, 300000, k.label, { fontSize: 1150, color: C.grey }));
      });

      const notes: string[] = [];
      notes.push(`${formatNumber(total)} firmanın entegrasyonu yürütülüyor; ${formatNumber(done)} tanesi tamamlandı (%${pct(done, total)}), ${formatNumber(canli)} tanesi canlıda.`);
      if (testSatisi) notes.push(`${formatNumber(testSatisi)} firmada test satışı / pilot aşaması geçildi.`);
      if (faturaliCihaz) notes.push(`Canlı entegrasyonlardan son ayda ${formatNumber(faturaliCihaz)} cihaz faturalandı.`);
      if (mevcutPos) notes.push(`Entegrasyondaki firmaların toplam mevcut POS potansiyeli: ${formatNumber(mevcutPos)}.`);
      for (const s of groupStats) {
        notes.push(`${s.g.label}: ${formatNumber(s.list.length)} firma, ${formatNumber(s.done)} tamamlandı (%${pct(s.done, s.list.length)}).`);
      }
      const top = [...bucketCounts].filter((b) => b.bucket !== 'Faz yok').sort((a, b) => b.n - a.n)[0];
      if (top?.n) notes.push(`Devam eden firmaların en kalabalık grubu "${top.bucket}" aşamasında: ${formatNumber(top.n)} firma.`);
      if (stale.length) notes.push(`${formatNumber(stale.length)} firmada ${STALE_DAYS} gündür (veya hiç) hareket yok; takip gerekiyor.`);
      sectionTitle(c, M, 2700000, CW, 'Öne çıkanlar');
      notes.slice(0, 7).forEach((n, i) => {
        const y = 3120000 + i * 400000;
        c.add((id) => box(id, M + 60000, y + 120000, 110000, 110000, '', { fontSize: 100, fill: C.blue, line: C.blue, round: true }));
        c.add((id) => box(id, M + 280000, y, 8200000, 360000, n, { fontSize: 1300, color: C.text }));
      });
      return c.done();
    });
  }

  // 3) Charts: completion per group + phase distribution (drawn with shapes)
  {
    const page = pageOf();
    slides.push((startId) => {
      const c = new Canvas(startId);
      chrome(c, 'Genel Görünüm', dateLine, String(page));
      const half = (CW - 400000) / 2;

      const lx = M;
      sectionTitle(c, lx, 1300000, half, 'Gruba göre tamamlanma');
      const labelW = 1500000;
      const valW = 900000;
      const trackW = half - labelW - valW;
      groupStats.forEach((s, i) => {
        const y = 1850000 + i * 620000;
        c.add((id) => box(id, lx, y, labelW, 360000, s.g.label, { fontSize: 1200, bold: true, color: s.g.color }));
        c.add((id) => rect(id, lx + labelW, y + 60000, trackW, 240000, C.track, true));
        const dw = trackW * (s.done / s.list.length);
        if (dw > 0) c.add((id) => rect(id, lx + labelW, y + 60000, dw, 240000, C.greenBar, true));
        c.add((id) => box(id, lx + labelW + trackW, y, valW, 360000, `${formatNumber(s.done)} / ${formatNumber(s.list.length)}`, { fontSize: 1100, bold: true, color: C.navy, align: 'r' }));
        c.add((id) => box(id, lx + labelW, y + 310000, trackW, 220000, `%${pct(s.done, s.list.length)} tamamlandı`, { fontSize: 850, color: C.grey }));
      });
      const ly = 1850000 + Math.max(groupStats.length, 1) * 620000 + 60000;
      c.add((id) => rect(id, lx + labelW, ly + 60000, 160000, 160000, C.greenBar, true));
      c.add((id) => box(id, lx + labelW + 220000, ly, 1200000, 280000, 'Tamamlanan', { fontSize: 900, color: C.grey }));
      c.add((id) => rect(id, lx + labelW + 1450000, ly + 60000, 160000, 160000, C.track, true));
      c.add((id) => box(id, lx + labelW + 1670000, ly, 1200000, 280000, 'Devam eden', { fontSize: 900, color: C.grey }));

      const rx = M + half + 400000;
      sectionTitle(c, rx, 1300000, half, 'Durum dağılımı');
      const bLabelW = 2300000;
      const bValW = 500000;
      const bTrack = half - bLabelW - bValW;
      const max = Math.max(1, ...durumCounts.map((b) => b.n));
      const bars = [...durumCounts].reverse().map((b) => ({ label: DURUM_BADGE[b.key].text, n: b.n, color: b.key === 'canli' || b.key === 'tamamlandi' ? C.greenBar : C.blue }));
      bars.forEach((b, i) => {
        const y = 1850000 + i * 470000;
        c.add((id) => box(id, rx, y, bLabelW, 340000, b.label, { fontSize: 1000, color: C.text, bold: b.color === C.greenBar }));
        const bw = bTrack * (b.n / max);
        if (bw > 0) c.add((id) => rect(id, rx + bLabelW, y + 60000, bw, 220000, b.color, true));
        c.add((id) => box(id, rx + bLabelW + bw + 60000, y, bValW, 340000, formatNumber(b.n), { fontSize: 1100, bold: true, color: C.navy }));
      });
      return c.done();
    });
  }

  // 4) Group detail tables
  const detailCols = [
    { header: 'Firma', width: 2300000 },
    { header: 'Aktif Faz', width: 2100000 },
    { header: 'Durum', width: 1500000, align: 'ctr' as const },
    { header: 'Mevcut POS', width: 850000, align: 'ctr' as const },
    { header: 'Faturalı Cihaz', width: 900000, align: 'ctr' as const },
    { header: 'Son hareket', width: 850000, align: 'ctr' as const },
    { header: 'Son Not', width: CW - 8500000 },
  ];
  for (const s of groupStats) {
    const list = [...s.list].sort((a, b) => DURUM_ORDER.indexOf(b.durum) - DURUM_ORDER.indexOf(a.durum) || (b.aktifFazNo ?? -1) - (a.aktifFazNo ?? -1) || a.musteri.localeCompare(b.musteri, 'tr'));
    const pages = Math.ceil(list.length / ROWS_PER_SLIDE);
    for (let p = 0; p < pages; p += 1) {
      const chunk = list.slice(p * ROWS_PER_SLIDE, (p + 1) * ROWS_PER_SLIDE);
      const page = pageOf();
      slides.push((startId) => {
        const c = new Canvas(startId);
        chrome(c, `${s.g.label} Firmaları`, `${formatNumber(s.list.length)} firma · ${formatNumber(s.done)} tamamlandı (%${pct(s.done, s.list.length)}) · ${dateLine}${pages > 1 ? ` · ${p + 1}/${pages}` : ''}`, String(page));
        table(c, M, 1250000, detailCols, chunk.map((r) => {
          const fill = r.entegrasyonTamamlandi ? 'F0FDF4' : undefined;
          const d = daysSince(r.sonEventTarihi, today);
          return [
            { text: truncate(r.musteri, 30), bold: true, fill, color: C.navy },
            { text: r.aktifFazNo != null ? truncate(`Faz ${r.aktifFazNo}${r.aktifFazAdi ? ` · ${r.aktifFazAdi}` : ''}`, 28) : '—', fill },
            { ...statusBadge(r), fill },
            { text: r.mevcutPosSayisi != null ? formatNumber(r.mevcutPosSayisi) : '—', fill },
            { text: r.faturaliCihaz ? formatNumber(r.faturaliCihaz) : '—', fill, bold: r.faturaliCihaz > 0, color: r.faturaliCihaz > 0 ? C.green : C.grey },
            { text: d == null ? '—' : d === 0 ? 'Bugün' : `${d} gün`, fill, color: d != null && d >= STALE_DAYS ? C.red : C.text },
            { text: truncate(r.sonNot ?? '—', 34), fill, color: C.grey },
          ];
        }), 300000);
        return c.done();
      });
    }
  }

  // 5) Closing: risky firms + next steps
  {
    const page = pageOf();
    const risky = [...stale].sort((a, b) => (daysSince(b.sonEventTarihi, today) ?? 1e9) - (daysSince(a.sonEventTarihi, today) ?? 1e9) || a.musteri.localeCompare(b.musteri, 'tr')).slice(0, 10);
    const nearDone = open.filter((r) => (r.aktifFazNo ?? 0) >= 10).length;
    const none = inScope.filter((r) => !r.posTeblig).length;
    const steps: string[] = [];
    if (stale.length) steps.push(`${formatNumber(stale.length)} hareketsiz firma için takip toplantısı planlanmalı.`);
    if (nearDone) steps.push(`Sertifikasyon / yaygınlaştırma aşamasındaki ${formatNumber(nearDone)} firma kısa vadede tamamlanabilir; önceliklendirilmeli.`);
    if (none) steps.push(`${formatNumber(none)} firmanın EFT-POS / 507 bilgisi netleştirilip künyeye işlenmeli.`);
    steps.push('Tamamlanan firmalarda saha yaygınlaştırma ve satış takibi sürdürülmeli.');
    slides.push((startId) => {
      const c = new Canvas(startId);
      chrome(c, 'Riskler ve Sonraki Adımlar', dateLine, String(page));
      const lw = 6700000;
      sectionTitle(c, M, 1300000, lw, `Hareketsiz firmalar (${STALE_DAYS}+ gün)`);
      if (risky.length) {
        table(c, M, 1700000, [
          { header: 'Firma', width: 2600000 },
          { header: 'Grup', width: 1100000 },
          { header: 'Aktif Faz', width: 2000000 },
          { header: 'Son hareket', width: lw - 5700000, align: 'ctr' },
        ], risky.map((r) => {
          const d = daysSince(r.sonEventTarihi, today);
          return [
            { text: truncate(r.musteri, 32), bold: true, color: C.navy },
            { text: POS_GROUPS.find((g) => g.key === groupKey(r))?.label ?? '—' },
            { text: r.aktifFazNo != null ? truncate(`Faz ${r.aktifFazNo}${r.aktifFazAdi ? ` · ${r.aktifFazAdi}` : ''}`, 26) : '—' },
            { text: d == null ? 'Hareket yok' : `${d} gün`, bold: true, color: C.red },
          ];
        }), 300000);
        if (stale.length > risky.length) c.add((id) => box(id, M, 1700000 + 300000 + risky.length * 300000 + 60000, lw, 260000, `+${formatNumber(stale.length - risky.length)} firma daha (tam liste raporda)`, { fontSize: 900, color: C.grey }));
      } else {
        c.add((id) => box(id, M, 1750000, lw, 400000, 'Hareketsiz firma yok.', { fontSize: 1300, color: C.green, bold: true }));
      }

      const rx = M + lw + 300000;
      const rw = CW - lw - 300000;
      c.add((id) => box(id, rx, 1300000, rw, 4700000, '', { fontSize: 100, fill: C.navy, line: C.navy, round: 4000 }));
      c.add((id) => box(id, rx + 250000, 1450000, rw - 500000, 400000, 'Sonraki adımlar', { fontSize: 1600, bold: true, color: C.white }));
      c.add((id) => rect(id, rx + 250000, 1870000, 700000, 25400, C.sky));
      steps.slice(0, 5).forEach((st, i) => {
        const y = 2050000 + i * 760000;
        c.add((id) => box(id, rx + 250000, y, 380000, 380000, String(i + 1), { fontSize: 1200, bold: true, color: C.navy, fill: C.sky, line: C.sky, align: 'ctr', round: true }));
        c.add((id) => box(id, rx + 750000, y - 100000, rw - 1000000, 620000, st, { fontSize: 1100, color: C.white }));
      });
      return c.done();
    });
  }
  return slides;
}

export type DeckBrand = { background: Buffer | Uint8Array; logo: Buffer | Uint8Array };

/** Same packaging approach as the Takip Listesi deck, plus brand images related from every slide. */
export async function assembleDeck(templateBuffer: Buffer | Uint8Array, slides: Draw[], brand: DeckBrand): Promise<Buffer> {
  if (!slides.length) throw new Error('Sunum için slayt bulunamadı.');
  const zip = await JSZip.loadAsync(templateBuffer);
  const originalSlideNos = Object.keys(zip.files)
    .map((name) => name.match(/^ppt\/slides\/slide(\d+)\.xml$/))
    .filter((m): m is RegExpMatchArray => m != null)
    .map((m) => Number(m[1]))
    .sort((a, b) => a - b);
  if (!originalSlideNos.length) throw new Error('PPTX şablonunda slayt bulunamadı.');

  zip.file('ppt/media/pax-antet-bg.png', brand.background);
  zip.file('ppt/media/pax-logo.png', brand.logo);
  const ctPath = '[Content_Types].xml';
  const ct = await zip.file(ctPath)!.async('string');
  if (!/Extension="png"/i.test(ct)) zip.file(ctPath, ct.replace(/(<Types[^>]*>)/, '$1<Default Extension="png" ContentType="image/png"/>'));
  const imageType = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image';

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
    const relsPath = `ppt/slides/_rels/slide${slideNo}.xml.rels`;
    const rels = (await zip.file(relsPath)?.async('string')) ?? '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
    const extra = `<Relationship Id="${REL_BG}" Type="${imageType}" Target="../media/pax-antet-bg.png"/><Relationship Id="${REL_LOGO}" Type="${imageType}" Target="../media/pax-logo.png"/>`;
    zip.file(relsPath, rels.replace(/<Relationship Id="rIdPax[^"]*"[^>]*\/>/g, '').replace('</Relationships>', `${extra}</Relationships>`));
  }
  for (const slideNo of originalSlideNos) await removeSlide(zip, slideNo);
  await sanitizePresentationPackage(zip);
  await pruneOrphanParts(zip);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}


