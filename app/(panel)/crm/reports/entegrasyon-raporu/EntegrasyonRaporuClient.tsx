'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { FilterBar } from '@/components/filters/FilterBar';
import { normalizeDepartments } from '@/lib/departments';
import type { PageFilterConfig } from '@/lib/filters/schema';
import { parsePhaseRange, trFold } from '@/lib/filters/sql';
import { useUrlFilters } from '@/lib/filters/use-url-filters';
import { posTebligLabel } from '@/lib/pos-teblig';
import { DURUM_STAGES, durumLabel, type DurumKey } from '@/lib/reports/entegrasyon-durum';

const DURUM_TONE: Record<DurumKey, { bg: string; color: string }> = {
  baslamadi: { bg: '#f1f5f9', color: '#475569' },
  gelistirme: { bg: '#fef3c7', color: '#92400e' },
  test: { bg: '#e0e7ff', color: '#3730a3' },
  pilot: { bg: '#cffafe', color: '#155e75' },
  tamamlandi: { bg: '#dcfce7', color: '#166534' },
  canli: { bg: '#166534', color: '#ffffff' },
};

const yesNo = (v: boolean) => (v ? '✓' : '—');

const POS_TONE: Record<string, { bg: string; color: string }> = {
  vuk507: { bg: '#ede9fe', color: '#5b21b6' },
  eft_pos: { bg: '#dbeafe', color: '#1e40af' },
  both: { bg: '#dcfce7', color: '#166534' },
};
const POS_FILTERS = [
  { key: '', label: 'Tümü' },
  { key: 'vuk507', label: '507' },
  { key: 'eft_pos', label: 'EFT-POS' },
  { key: 'both', label: 'EFT-POS + 507' },
  { key: 'none', label: 'Seçilmedi' },
];

const KOLU_SIRA: Record<string, number> = { Retail: 0, Bank: 1, Vertical: 2 };

type Row = {
  customerId: string;
  musteri: string;
  isKolu: string | null;
  mevcutPosSayisi: number | null;
  entegrasyonModeli: string;
  aktifFazNo: number | null;
  aktifFazAdi: string | null;
  entegrasyonTamamlandi: boolean;
  sonNot: string | null;
  sonEventTarihi: string | null;
  posTeblig: string | null;
  accountManager: string | null;
  inIntegration: boolean;
  faturaliCihaz: number;
  sonFaturaAyi: string | null;
  durum: DurumKey;
  testSatisi: boolean;
  canli: boolean;
};

type Payload = {
  filters: { isKolu: string };
  summary: { total: number };
  rows: Row[];
  isKoluOptions: string[];
  allowedDepartments?: string[] | null;
};

const NO_ACCOUNT = 'Atanmamış';
// URL'deki owner değeri yalnız [A-Za-z0-9_-] kabul ediyor (lib/filters/schema.ts): isimden ASCII anahtar üret.
const amKey = (name: string | null) => trFold(name ?? NO_ACCOUNT)
  .replace(/ı/g, 'i').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ş/g, 's').replace(/ö/g, 'o').replace(/ç/g, 'c')
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 64) || 'x';
const EMPTY: Payload = { filters: { isKolu: '' }, summary: { total: 0 }, rows: [], isKoluOptions: [] };

function xlsxEscape(value: unknown) {
  return String(value ?? '')
    .split('').filter((ch) => ch.charCodeAt(0) >= 32 || ch.charCodeAt(0) === 9).join('')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function columnName(index: number) {
  let name = '';
  let n = index + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    name = String.fromCharCode(65 + rem) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

function xlsxCell(ref: string, value: unknown, styleId = 1) {
  const text = String(value ?? '').trim() || '-';
  return `<c r="${ref}" t="inlineStr" s="${styleId}"><is><t>${xlsxEscape(text)}</t></is></c>`;
}

async function downloadStyledXlsx(filename: string, header: string[], dataRows: unknown[][]) {
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  const widths = header.map((title, index) => Math.min(index <= 6 ? 52 : 24, Math.max(index <= 6 ? 18 : 14, Math.max(String(title).length, ...dataRows.map((row) => String(row[index] ?? '').length)) + 3)));
  const cols = widths.map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`).join('');
  const headerRow = `<row r="1" ht="24" customHeight="1">${header.map((title, index) => xlsxCell(`${columnName(index)}1`, title, 2)).join('')}</row>`;
  const bodyRows = (dataRows.length ? dataRows : [Array(header.length).fill('')]).map((row, rowIndex) => {
    const excelRow = rowIndex + 2;
    const styleId = rowIndex % 2 === 0 ? 1 : 3;
    const cells = header.map((_, colIndex) => xlsxCell(`${columnName(colIndex)}${excelRow}`, row[colIndex], styleId)).join('');
    return `<row r="${excelRow}">${cells}</row>`;
  }).join('');
  const lastCell = `${columnName(header.length - 1)}${Math.max(dataRows.length + 1, 2)}`;

  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`);
  zip.folder('_rels')?.file('.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`);
  zip.folder('docProps')?.file('core.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:creator>PAX CRM</dc:creator><cp:lastModifiedBy>PAX CRM</cp:lastModifiedBy><dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString()}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${new Date().toISOString()}</dcterms:modified></cp:coreProperties>`);
  zip.folder('docProps')?.file('app.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>PAX CRM</Application><DocSecurity>0</DocSecurity><ScaleCrop>false</ScaleCrop><HeadingPairs><vt:vector size="2" baseType="variant"><vt:variant><vt:lpstr>Worksheets</vt:lpstr></vt:variant><vt:variant><vt:i4>1</vt:i4></vt:variant></vt:vector></HeadingPairs><TitlesOfParts><vt:vector size="1" baseType="lpstr"><vt:lpstr>Entegrasyon Raporu</vt:lpstr></vt:vector></TitlesOfParts></Properties>`);
  const xl = zip.folder('xl');
  xl?.file('workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Entegrasyon Raporu" sheetId="1" r:id="rId1"/></sheets></workbook>`);
  xl?.folder('_rels')?.file('workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
  xl?.file('styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="@"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Arial"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Arial"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1F4E79"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFB7C9DA"/></left><right style="thin"><color rgb="FFB7C9DA"/></right><top style="thin"><color rgb="FFB7C9DA"/></top><bottom style="thin"><color rgb="FFB7C9DA"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"><alignment vertical="center"/></xf><xf numFmtId="164" fontId="1" fillId="2" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"><alignment vertical="center"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`);
  xl?.folder('worksheets')?.file('sheet1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><dimension ref="A1:${lastCell}"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="18"/><cols>${cols}</cols><sheetData>${headerRow}${bodyRows}</sheetData><autoFilter ref="A1:${columnName(header.length - 1)}${Math.max(dataRows.length + 1, 2)}"/><pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>`);

  const blob = await zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const href = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = href;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(href);
}

export default function EntegrasyonRaporuClient() {
  const [data, setData] = useState<Payload>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);
  const [loadedAt, setLoadedAt] = useState<Date | null>(null);
  const [posFilter, setPosFilter] = useState('');
  const [durumFilter, setDurumFilter] = useState<DurumKey | ''>('');

  const allowedDepartments = useMemo(
    () => (data.allowedDepartments?.length ? normalizeDepartments(data.allowedDepartments) : null),
    [data.allowedDepartments],
  );
  const phaseOptions = useMemo(() => {
    const names = new Map<number, string | null>();
    for (const r of data.rows) if (r.aktifFazNo != null && !names.has(r.aktifFazNo)) names.set(r.aktifFazNo, r.aktifFazAdi);
    return [...names.entries()].sort((a, b) => a[0] - b[0])
      .map(([no, name]) => ({ value: String(no), label: `Faz ${no}${name ? ` — ${name}` : ''}` }));
  }, [data.rows]);
  const modelOptions = useMemo(
    () => [...new Set(data.rows.map((r) => r.entegrasyonModeli).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, 'tr')).map((m) => ({ value: m, label: m })),
    [data.rows],
  );
  const ownerOptions = useMemo(
    () => [...new Set(data.rows.map((r) => r.accountManager ?? NO_ACCOUNT))]
      .sort((a, b) => (a === NO_ACCOUNT ? 1 : b === NO_ACCOUNT ? -1 : a.localeCompare(b, 'tr')))
      .map((m) => ({ value: amKey(m), label: m })),
    [data.rows],
  );
  // Ayrı "model" filtre anahtarı yok: 'status' alanı "Model" etiketiyle kullanılır.
  const filterConfig = useMemo<PageFilterConfig>(() => ({
    keys: ['department', 'owner', 'phase', 'status', 'q'],
    labels: { status: 'Model', owner: 'Account Manager' },
    options: { phase: phaseOptions, status: modelOptions, owner: ownerOptions },
  }), [phaseOptions, modelOptions, ownerOptions]);
  const { values } = useUrlFilters(filterConfig, { allowedDepartments });
  const isKolu = values.department ?? '';

  const load = useCallback(async (isKoluFilter: string) => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (isKoluFilter) params.set('isKolu', isKoluFilter);
      const res = await fetch(`/api/reports/entegrasyon-firmalari?${params.toString()}`, { cache: 'no-store' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.message || 'Rapor yüklenemedi.');
      setData(json);
      setLoadedAt(new Date());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Rapor yüklenemedi.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(isKolu); }, [load, isKolu]);

  // Every filter except EFT-POS / 507, so the summary cards keep their counts.
  const baseRows = useMemo(() => {
    const phase = values.phase ? parsePhaseRange(values.phase) : null;
    const q = values.q ? trFold(values.q) : '';
    return data.rows
      .filter((r) => !phase || (r.aktifFazNo != null && r.aktifFazNo >= phase.min && r.aktifFazNo <= phase.max))
      .filter((r) => !values.status || r.entegrasyonModeli === values.status)
      .filter((r) => !values.owner || amKey(r.accountManager) === values.owner)
      .filter((r) => !q || trFold(`${r.musteri} ${r.accountManager ?? ''} ${r.sonNot ?? ''}`).includes(q));
  }, [data.rows, values.phase, values.status, values.owner, values.q]);

  const posCounts = useMemo(() => {
    const c: Record<string, { total: number; done: number }> = {};
    for (const f of POS_FILTERS) c[f.key] = { total: 0, done: 0 };
    for (const r of baseRows) {
      for (const key of ['', r.posTeblig ?? 'none']) {
        c[key].total += 1;
        if (r.entegrasyonTamamlandi) c[key].done += 1;
      }
    }
    return c;
  }, [baseRows]);

  const posRows = useMemo(
    () => baseRows.filter((r) => !posFilter || (posFilter === 'none' ? !r.posTeblig : r.posTeblig === posFilter)),
    [baseRows, posFilter],
  );

  const durumCounts = useMemo(() => {
    const c = Object.fromEntries(DURUM_STAGES.map((s) => [s.key, { firma: 0, pos: 0 }])) as Record<DurumKey, { firma: number; pos: number }>;
    for (const r of posRows) {
      c[r.durum].firma += 1;
      c[r.durum].pos += r.mevcutPosSayisi ?? 0;
    }
    return c;
  }, [posRows]);

  const kpi = useMemo(() => ({
    testSatisi: posRows.filter((r) => r.testSatisi).length,
    tamamlandi: posRows.filter((r) => r.entegrasyonTamamlandi).length,
    canli: posRows.filter((r) => r.canli).length,
    mevcutPos: posRows.reduce((s, r) => s + (r.mevcutPosSayisi ?? 0), 0),
    canliPos: posRows.filter((r) => r.canli).reduce((s, r) => s + (r.mevcutPosSayisi ?? 0), 0),
    faturaliCihaz: posRows.reduce((s, r) => s + r.faturaliCihaz, 0),
  }), [posRows]);

  const sortedRows = useMemo(() => {
    return posRows
      .filter((r) => !durumFilter || r.durum === durumFilter)
      .sort((a, b) => {
        const sa = KOLU_SIRA[a.isKolu ?? ''] ?? 99;
        const sb = KOLU_SIRA[b.isKolu ?? ''] ?? 99;
        if (sa !== sb) return sa - sb;
        return a.musteri.localeCompare(b.musteri, 'tr');
      });
  }, [posRows, durumFilter]);

  const exportExcel = useCallback(async () => {
    setExporting(true);
    try {
      const header = ['Firma', 'Account Manager', 'Durum', 'Test Satışı', 'Entegrasyon Tamamlandı', 'Canlıda', 'Mevcut Pos Sayısı', 'Faturalı Cihaz (son ay)', 'Son Fatura Ayı', 'EFT-POS / 507', 'Entegrasyon Modeli', 'İş Kolu', 'Aktif Faz', 'Son Not', 'Son Not Tarihi'];
      const rows = sortedRows.map((row) => [
        row.musteri,
        row.accountManager ?? '-',
        durumLabel(row.durum),
        row.testSatisi ? 'Evet' : 'Hayır',
        row.entegrasyonTamamlandi ? 'Evet' : 'Hayır',
        row.canli ? 'Evet' : 'Hayır',
        row.mevcutPosSayisi ?? '-',
        row.faturaliCihaz || '-',
        row.sonFaturaAyi ?? '-',
        posTebligLabel(row.posTeblig),
        row.entegrasyonModeli,
        row.isKolu ?? '-',
        row.aktifFazNo != null ? `Faz ${row.aktifFazNo}${row.aktifFazAdi ? ` — ${row.aktifFazAdi}` : ''}` : '-',
        row.sonNot ?? '-',
        row.sonEventTarihi ? new Date(row.sonEventTarihi).toLocaleDateString('tr-TR') : '-',
      ]);
      await downloadStyledXlsx('entegrasyon-raporu.xlsx', header, rows);
    } finally {
      setExporting(false);
    }
  }, [sortedRows]);

  const [deckBusy, setDeckBusy] = useState(false);
  const downloadDeck = useCallback(async () => {
    setDeckBusy(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (isKolu) params.set('isKolu', isKolu);
      if (posFilter) params.set('pos', posFilter);
      const res = await fetch(`/api/reports/entegrasyon-firmalari/pptx?${params.toString()}`, { cache: 'no-store' });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        throw new Error(json?.message || 'Sunum oluşturulamadı.');
      }
      const blob = await res.blob();
      const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? 'entegrasyon-durumu.pptx';
      const href = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = href;
      link.download = name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(href);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sunum oluşturulamadı.');
    } finally {
      setDeckBusy(false);
    }
  }, [isKolu, posFilter]);

  return (
    <main className="pax-page-container">
      <div className="pax-card" style={{ padding: 20, marginBottom: 16 }}>
        <h1 style={{ margin: 0, fontSize: 20 }}>KasaPOS Entegrasyon Raporu</h1>
        <p style={{ margin: '6px 0 0', color: 'var(--text-3)', fontSize: 13 }}>
          Entegrasyon firmaları ne durumda: test satışı yapıldı mı, entegrasyon tamamlandı mı, canlıya çıktı mı.
          Durum yalnız entegrasyon fazından türetilir; faz girilmemiş firma boş görünür.
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 14 }}>
          {[
            { label: 'Test satışı yapıldı', value: kpi.testSatisi, sub: `${posRows.length} firmadan` },
            { label: 'Entegrasyon tamamlandı', value: kpi.tamamlandi, sub: `${posRows.length} firmadan` },
            { label: 'Canlıda', value: kpi.canli, sub: `${kpi.canliPos.toLocaleString('tr-TR')} mevcut POS` },
            { label: 'Mevcut POS (toplam)', value: kpi.mevcutPos, sub: 'künye' },
            { label: 'Faturalı cihaz (son ay)', value: kpi.faturaliCihaz, sub: 'Hizmet Faturaları' },
          ].map((k) => (
            <div key={k.label} style={{ padding: '10px 14px', minWidth: 150, borderRadius: 12, border: '1px solid var(--border-1, #e5e7eb)', background: 'var(--surface-2, #f8fafc)' }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-3)' }}>{k.label}</div>
              <div style={{ fontSize: 22, fontWeight: 800 }}>{k.value.toLocaleString('tr-TR')}</div>
              <div style={{ fontSize: 11, color: 'var(--text-3)' }}>{k.sub}</div>
            </div>
          ))}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
          <button
            type="button"
            onClick={() => setDurumFilter('')}
            style={{ padding: '6px 12px', borderRadius: 999, cursor: 'pointer', fontSize: 12, fontWeight: 700, border: durumFilter === '' ? '2px solid var(--accent, #0e6fc7)' : '1px solid var(--border-1, #e5e7eb)', background: 'transparent' }}
          >
            Tüm durumlar · {posRows.length}
          </button>
          {DURUM_STAGES.map((s) => {
            const c = durumCounts[s.key];
            const tone = DURUM_TONE[s.key];
            return (
              <button
                key={s.key}
                type="button"
                onClick={() => setDurumFilter(durumFilter === s.key ? '' : s.key)}
                title={`${c.pos.toLocaleString('tr-TR')} mevcut POS`}
                style={{ padding: '6px 12px', borderRadius: 999, cursor: 'pointer', fontSize: 12, fontWeight: 700, background: tone.bg, color: tone.color, border: durumFilter === s.key ? '2px solid var(--accent, #0e6fc7)' : '1px solid transparent' }}
              >
                {s.label} · {c.firma}
              </button>
            );
          })}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 14 }}>
          {POS_FILTERS.map((f) => {
            const c = posCounts[f.key] ?? { total: 0, done: 0 };
            const active = posFilter === f.key;
            const tone = POS_TONE[f.key];
            return (
              <button
                key={f.key || 'all'}
                type="button"
                onClick={() => setPosFilter(f.key)}
                style={{
                  textAlign: 'left', padding: '10px 14px', minWidth: 140, borderRadius: 12, cursor: 'pointer',
                  border: active ? '2px solid var(--accent, #0e6fc7)' : '1px solid var(--border-1, #e5e7eb)',
                  background: tone?.bg ?? 'var(--surface-2, #f8fafc)', color: tone?.color ?? 'inherit',
                }}
              >
                <div style={{ fontSize: 12, fontWeight: 700, opacity: 0.85 }}>{f.label}</div>
                <div style={{ fontSize: 22, fontWeight: 800 }}>{c.total.toLocaleString('tr-TR')}</div>
                <div style={{ fontSize: 11, opacity: 0.8 }}>✅ {c.done} tamamlandı · {c.total - c.done} devam</div>
              </button>
            );
          })}
        </div>
        <div style={{ marginTop: 14 }}>
          <FilterBar
            config={filterConfig}
            allowedDepartments={allowedDepartments}
            actions={(
              <>
                <span style={{ fontSize: 13, color: 'var(--text-3)' }}>
                  {sortedRows.length.toLocaleString('tr-TR')} firma
                  {loadedAt ? ` · Veri tarihi: ${loadedAt.toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' })}` : ''}
                </span>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => void exportExcel()}
                  disabled={exporting || !sortedRows.length}
                >
                  {exporting ? 'Hazırlanıyor…' : 'Excel İndir'}
                </button>
                <button
                  type="button"
                  className="primary"
                  onClick={() => void downloadDeck()}
                  disabled={deckBusy || !data.rows.length}
                  title="Seçili departman ve EFT-POS / 507 kartına göre PowerPoint sunumu"
                >
                  {deckBusy ? 'Sunum hazırlanıyor…' : 'Sunum İndir (PPTX)'}
                </button>
              </>
            )}
          />
        </div>
      </div>

      {error && (
        <div className="pax-card" style={{ padding: 16, marginBottom: 16, color: '#dc2626' }}>{error}</div>
      )}

      <div className="pax-card" style={{ padding: 0, overflow: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--border-1, #e5e7eb)' }}>
              <th style={{ padding: '10px 14px' }}>Firma</th>
              <th style={{ padding: '10px 14px', whiteSpace: 'nowrap' }}>Account Manager</th>
              <th style={{ padding: '10px 14px' }}>Durum</th>
              <th style={{ padding: '10px 8px', whiteSpace: 'nowrap', textAlign: 'center' }}>Test Satışı</th>
              <th style={{ padding: '10px 8px', whiteSpace: 'nowrap', textAlign: 'center' }}>Tamamlandı</th>
              <th style={{ padding: '10px 8px', whiteSpace: 'nowrap', textAlign: 'center' }}>Canlı</th>
              <th style={{ padding: '10px 14px', whiteSpace: 'nowrap', textAlign: 'right' }}>Faturalı Cihaz</th>
              <th style={{ padding: '10px 14px', whiteSpace: 'nowrap' }}>EFT-POS / 507</th>
              <th style={{ padding: '10px 14px' }}>Model</th>
              <th style={{ padding: '10px 14px' }}>İş Kolu</th>
              <th style={{ padding: '10px 40px 10px 14px', whiteSpace: 'nowrap', textAlign: 'right' }}>Mevcut Pos Sayısı</th>
              <th style={{ padding: '10px 14px' }}>Aktif Faz</th>
              <th style={{ padding: '10px 14px' }}>Son Not</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={13} style={{ padding: 20, textAlign: 'center', color: 'var(--text-3)' }}>Yükleniyor…</td></tr>
            ) : sortedRows.length === 0 ? (
              <tr><td colSpan={13} style={{ padding: 20, textAlign: 'center', color: 'var(--text-3)' }}>Kayıt yok.</td></tr>
            ) : sortedRows.map((row) => {
              // 16.09: eşik artık sunucuda hesaplanıyor (crm_entegrasyon_durumu, migration 037) —
              // iş ortağı vs son müşteri farklı fazlarda "tamamlandı" sayılıyor, tek sabit sayı
              // (eskiden burada sabit >=9 idi) ikisine birden uymuyordu.
              const done = row.entegrasyonTamamlandi;
              return (
                <tr
                  key={row.customerId}
                  style={{
                    borderBottom: '1px solid var(--border-1, #f1f5f9)',
                    background: done ? 'rgba(34,197,94,0.15)' : undefined,
                  }}
                >
                  <td style={{ padding: '10px 14px', fontWeight: 600 }}>{row.musteri}</td>
                  <td style={{ padding: '10px 14px', whiteSpace: 'nowrap', color: row.accountManager ? undefined : 'var(--text-3)' }}>{row.accountManager ?? '—'}</td>
                  <td style={{ padding: '10px 14px' }}>
                    <span style={{ fontSize: 12, fontWeight: 700, padding: '2px 8px', borderRadius: 8, whiteSpace: 'nowrap', background: DURUM_TONE[row.durum].bg, color: DURUM_TONE[row.durum].color }}>{durumLabel(row.durum)}</span>
                  </td>
                  {[row.testSatisi, row.entegrasyonTamamlandi, row.canli].map((v, i) => (
                    <td key={i} style={{ padding: '10px 8px', textAlign: 'center', fontWeight: 700, color: v ? '#15803d' : 'var(--text-3)' }}>{yesNo(v)}</td>
                  ))}
                  <td style={{ padding: '10px 14px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }} title={row.sonFaturaAyi ? `Son fatura ayı: ${row.sonFaturaAyi}` : 'KasaPOS faturası yok'}>
                    {row.faturaliCihaz ? row.faturaliCihaz.toLocaleString('tr-TR') : '—'}
                  </td>
                  <td style={{ padding: '10px 14px' }}>
                    {row.posTeblig ? (
                      <span style={{ fontSize: 12, fontWeight: 700, padding: '2px 8px', borderRadius: 8, whiteSpace: 'nowrap', background: POS_TONE[row.posTeblig]?.bg, color: POS_TONE[row.posTeblig]?.color }}>{posTebligLabel(row.posTeblig)}</span>
                    ) : <span style={{ color: 'var(--text-3)' }}>—</span>}
                  </td>
                  <td style={{ padding: '10px 14px' }}>
                    {row.entegrasyonModeli}
                    {!row.inIntegration ? <div style={{ fontSize: 11, color: 'var(--text-3)' }}>entegrasyon süreci yok</div> : null}
                  </td>
                  <td style={{ padding: '10px 14px' }}>{row.isKolu ?? '—'}</td>
                  <td style={{ padding: '10px 40px 10px 14px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{row.mevcutPosSayisi == null ? '—' : row.mevcutPosSayisi.toLocaleString('tr-TR')}</td>
                  <td style={{ padding: '10px 14px', fontWeight: done ? 700 : 400, color: done ? '#15803d' : undefined }}>
                    {row.aktifFazNo != null ? `Faz ${row.aktifFazNo}${row.aktifFazAdi ? ` — ${row.aktifFazAdi}` : ''}` : '—'}
                    {done ? ' ✅' : ''}
                  </td>
                  <td style={{ padding: '10px 14px', maxWidth: 360 }}>
                    {row.sonNot ?? '—'}
                    {row.sonEventTarihi ? <div style={{ fontSize: 11, color: 'var(--text-3)' }}>{new Date(row.sonEventTarihi).toLocaleDateString('tr-TR')}</div> : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </main>
  );
}
