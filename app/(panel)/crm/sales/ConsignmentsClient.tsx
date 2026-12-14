'use client';

// Konsinye Cihaz Takibi — müşteriye konsinye verilen cihazlar: kimde, hangi model, kaç adet, süre ne zaman doluyor.

import { Fragment, useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import {
  CONSIGNMENT_STATUS_LABEL, daysLeft, dueState, formatGsm, groupActive, gsmDigits, isValidGsm, parseSerials,
  type ConsignmentRow, type ConsignmentStatus,
} from '@/lib/consignments/shared';
import { istanbulDayKey } from '@/lib/reports/live-board-shared';
import { formatDayShort } from '@/lib/utils';
import { buildWorkbookBlob, dateCell, downloadBlob } from '@/lib/xlsx/simple-workbook';

type Customer = { id: string; musteri: string };
type Product = { id: string; name: string; product_type: string };
type ItemLine = { model: string; serials: string[]; draft: string };

type FormState = {
  id: string | null;
  customer_id: string;
  model: string;
  serials: string;
  items: ItemLine[];
  consignment_date: string;
  duration_days: string;
  contact_name: string;
  contact_gsm: string;
  note: string;
  status: ConsignmentStatus;
};

const todayKey = () => istanbulDayKey(new Date());
const fmtDate = (key: string | null) => formatDayShort(key ?? undefined);

const DEFAULT_DURATION_DAYS = '90';
const emptyLine = (): ItemLine => ({ model: '', serials: [], draft: '' });
// Kalemin kesinleşmiş seri'leri + henüz Enter'lanmamış taslak.
const lineSerials = (line: ItemLine) => [...line.serials, ...parseSerials(line.draft)];

const emptyForm = (): FormState => ({
  id: null, customer_id: '', model: '', serials: '', items: [emptyLine()], consignment_date: todayKey(), duration_days: DEFAULT_DURATION_DAYS,
  contact_name: '', contact_gsm: '', note: '', status: 'active',
});

export default function ConsignmentsClient() {
  const [rows, setRows] = useState<ConsignmentRow[]>([]);
  const [canCreate, setCanCreate] = useState(false);
  const [canEdit, setCanEdit] = useState(false);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<'' | ConsignmentStatus>('');
  const [onlyDue, setOnlyDue] = useState(false);
  const [customers, setCustomers] = useState<Customer[] | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [form, setForm] = useState<FormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [formErr, setFormErr] = useState<string | null>(null);
  const today = todayKey();

  const load = useCallback(async () => {
    setLoading(true);
    setMsg(null);
    try {
      const res = await fetch('/api/consignments/list', { cache: 'no-store' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.message || 'Liste yüklenemedi.');
      setRows(json.rows ?? []);
      setCanCreate(Boolean(json.canCreate));
      setCanEdit(Boolean(json.canEdit));
    } catch (error) {
      setMsg(error instanceof Error ? error.message : 'Liste yüklenemedi.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  // Müşteri (yetkiye göre) + ürün kataloğu: "+ Satış Ekle" ile aynı kaynak (Ürün & Fiyat Yönetimi).
  const ensureCustomers = useCallback(async () => {
    if (customers) return;
    const res = await fetch('/api/sales/options', { cache: 'no-store' });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json?.message || 'Müşteri / ürün listesi yüklenemedi.');
    setCustomers(json.customers ?? []);
    // Fiziksel her şey: cihaz, çevre birimi, set. Hizmet (recurring) kalemleri konsinye olmaz.
    setProducts((json.products ?? []).filter((p: Product) => PHYSICAL_TYPES.includes(p.product_type) && p.name));
  }, [customers]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLocaleUpperCase('tr');
    return rows.filter((row) => {
      if (status && row.status !== status) return false;
      if (onlyDue) {
        const state = dueState(row, today);
        if (state !== 'overdue' && state !== 'soon') return false;
      }
      if (!needle) return true;
      return [row.musteri, row.model, row.serial_no, row.contact_name, row.sorumlu]
        .some((v) => String(v ?? '').toLocaleUpperCase('tr').includes(needle));
    });
  }, [rows, q, status, onlyDue, today]);

  // Liste: müşteri başına tek satır; cihazlar açılır alt satırda.
  const customerGroups = useMemo(() => {
    const map = new Map<string, ConsignmentRow[]>();
    for (const row of filtered) {
      const list = map.get(row.customer_id);
      if (list) list.push(row); else map.set(row.customer_id, [row]);
    }
    return [...map.values()].map((list) => {
      const open = list.filter((r) => r.status === 'active');
      const nearest = [...open].sort((a, b) => a.due_date.localeCompare(b.due_date))[0] ?? null;
      const models = new Map<string, number>();
      for (const r of list) models.set(r.model, (models.get(r.model) ?? 0) + 1);
      const contact = list.find((r) => r.contact_name || r.contact_gsm) ?? null;
      return {
        id: list[0].customer_id, musteri: list[0].musteri, sorumlu: list[0].sorumlu, rows: list, open: open.length, nearest, contact,
        models: [...models].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'tr')),
      };
    }).sort((a, b) => (a.nearest?.due_date ?? '9999').localeCompare(b.nearest?.due_date ?? '9999') || a.musteri.localeCompare(b.musteri, 'tr'));
  }, [filtered]);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const toggle = (id: string) => setExpanded((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const active = useMemo(() => rows.filter((r) => r.status === 'active'), [rows]);
  const byCustomer = useMemo(() => groupActive(rows, 'customer', today), [rows, today]);
  const byModel = useMemo(() => groupActive(rows, 'model', today), [rows, today]);
  const overdueCount = active.filter((r) => dueState(r, today) === 'overdue').length;
  const soonCount = active.filter((r) => dueState(r, today) === 'soon').length;
  // Seçilebilir modeller: yalnız Ürün & Fiyat Yönetimi'ndeki aktif fiziksel ürünler (tek doğru kaynak), tipe göre gruplu.
  const modelGroups = useMemo(() => PHYSICAL_TYPES.map((type) => ({
    type,
    names: [...new Set(products.filter((p) => p.product_type === type).map((p) => p.name.trim()))].sort((a, b) => a.localeCompare(b, 'tr')),
  })).filter((g) => g.names.length), [products]);

  async function openCreate() {
    setFormErr(null);
    try {
      await ensureCustomers();
      setForm(emptyForm());
    } catch (error) {
      setMsg(error instanceof Error ? error.message : 'Müşteri listesi yüklenemedi.');
    }
  }

  async function openEdit(row: ConsignmentRow) {
    setFormErr(null);
    await ensureCustomers().catch(() => undefined);
    setForm({
      id: row.id, customer_id: row.customer_id, model: row.model, serials: row.serial_no ?? '', items: [],
      consignment_date: row.consignment_date, duration_days: String(row.duration_days),
      contact_name: row.contact_name ?? '', contact_gsm: gsmDigits(row.contact_gsm ?? ''), note: row.note ?? '', status: row.status,
    });
  }

  // Konsinyeyi sonuçlandır: cihaz(lar) iade alındı ya da satışa döndü; kapanış tarihi bugün.
  // Tek cihaz veya müşterinin müşterideki tüm cihazları için çalışır.
  async function closeRows(list: ConsignmentRow[], next: 'returned' | 'sold', busyKey: string) {
    const targets = list.filter((r) => r.status === 'active');
    if (!targets.length) return;
    // Satışa çevirme gerçek satış kaydıdır: Satışlar ekranının "+ Satış ekle" penceresi müşteri + cihazlarla
    // dolu açılır; satış kaydedilince bu cihazlar sunucuda 'sold' olur.
    if (next === 'sold') {
      window.location.assign(`/crm/sales?fromConsignment=${targets.map((r) => r.id).join(',')}`);
      return;
    }
    const verb = next === 'returned' ? 'iade alındı' : 'satışa döndü';
    const what = targets.length === 1
      ? `${targets[0].model} (${targets[0].serial_no ?? 'seri yok'})`
      : `${targets.length} cihaz (${[...new Set(targets.map((r) => r.model))].join(', ')})`;
    if (!window.confirm(`${targets[0].musteri} — ${what} ${verb} olarak işaretlensin mi?`)) return;
    setBusyId(busyKey);
    setMsg(null);
    let done = 0;
    try {
      for (const row of targets) {
        const res = await fetch('/api/consignments/update', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            id: row.id, model: row.model, serial_no: row.serial_no ?? '', consignment_date: row.consignment_date,
            duration_days: row.duration_days, contact_name: row.contact_name ?? '', contact_gsm: row.contact_gsm ?? '',
            note: row.note ?? '', status: next, closed_date: today,
          }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(`${row.model} (${row.serial_no}): ${json?.message || 'kaydedilemedi.'}`);
        done += 1;
      }
      setMsg(`${targets[0].musteri}: ${what} ${verb}.`);
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'kaydedilemedi.';
      setMsg(done ? `${done}/${targets.length} cihaz işlendi, kalanı durdu — ${reason}` : reason);
    } finally {
      setBusyId(null);
      await load();
    }
  }

  async function save() {
    if (!form) return;
    const items = form.items.map((line) => ({ model: line.model, serials: [...new Set(lineSerials(line))] }));
    const problem = form.id
      ? (!form.model ? 'Model seçin.' : !form.serials.trim() ? 'Seri no zorunlu.' : null)
      : !form.customer_id ? 'Müşteri seçin.'
        : items.some((i) => !i.model) ? 'Her ürün için model seçin.'
          : items.some((i) => !i.serials.length) ? 'Her ürün için en az bir seri no girin.'
            : null;
    const gsmProblem = form.contact_gsm && !isValidGsm(form.contact_gsm) ? 'GSM 05xx xxx xx xx biçiminde olmalı.' : null;
    if (problem || gsmProblem) { setFormErr(problem || gsmProblem); return; }
    setSaving(true);
    setFormErr(null);
    try {
      const common = {
        consignment_date: form.consignment_date, duration_days: Number(form.duration_days),
        contact_name: form.contact_name, contact_gsm: form.contact_gsm, note: form.note,
      };
      const res = form.id
        ? await fetch('/api/consignments/update', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ...common, id: form.id, model: form.model, serial_no: form.serials.trim(), status: form.status }),
        })
        : await fetch('/api/consignments/create', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            ...common, customer_id: form.customer_id,
            items,
          }),
        });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.message || 'Kaydedilemedi.');
      setForm(null);
      setMsg(form.id ? 'Kayıt güncellendi.' : `${json.count ?? ''} cihaz eklendi.`);
      await load();
    } catch (error) {
      setFormErr(error instanceof Error ? error.message : 'Kaydedilemedi.');
    } finally {
      setSaving(false);
    }
  }

  async function exportExcel() {
    const header = ['Müşteri', 'Sorumlu', 'Model', 'Seri No', 'Konsinye Tarihi', 'Süre (gün)', 'Bitiş', 'Kalan Gün', 'İlgili Kişi', 'İlgili Kişi GSM', 'Durum', 'Kapanış', 'Not'];
    const list = filtered.map((r) => [
      r.musteri, r.sorumlu ?? '', r.model, r.serial_no, dateCell(r.consignment_date), r.duration_days, dateCell(r.due_date),
      r.status === 'active' ? daysLeft(r.due_date, today) : '', r.contact_name ?? '', r.contact_gsm ?? '',
      CONSIGNMENT_STATUS_LABEL[r.status], dateCell(r.closed_date), r.note ?? '',
    ]);
    const blob = await buildWorkbookBlob([
      { name: 'Cihazlar', rows: [header, ...list], widths: [32, 18, 18, 20, 14, 10, 14, 10, 20, 16, 14, 14, 30] },
      { name: 'Müşteri Bazında', rows: [['Müşteri', 'Müşterideki Cihaz', 'Süresi Geçen'], ...byCustomer.map((g) => [g.label, g.active, g.overdue])], widths: [36, 18, 14] },
      { name: 'Model Bazında', rows: [['Model', 'Müşterideki Cihaz', 'Süresi Geçen'], ...byModel.map((g) => [g.label, g.active, g.overdue])], widths: [24, 18, 14] },
    ], { title: 'Konsinye Cihazlar' });
    downloadBlob(blob, `Konsinye_Cihazlar_${today}.xlsx`);
  }

  const totalQty = form && !form.id ? form.items.reduce((sum, line) => sum + lineSerials(line).length, 0) : 0;
  // Tüm kalemlerdeki seri'ler: aynı seri iki kez girilemesin.
  const usedSerials = new Set(form && !form.id ? form.items.flatMap((line) => line.serials.map((s) => s.toLocaleUpperCase('tr'))) : []);
  const setLine = (index: number, patch: Partial<ItemLine>) => {
    if (!form) return;
    setForm({ ...form, items: form.items.map((line, i) => (i === index ? { ...line, ...patch } : line)) });
  };

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div className="pax-hero" style={{ padding: '18px 20px', borderRadius: 18 }}>
        <h1 className="pax-hero-title" style={{ fontSize: 28, marginBottom: 4 }}>Konsinye Cihazlar</h1>
        <p className="pax-hero-description">Müşteriye konsinye verilen cihazlar: kimde, hangi model, kaç adet ve süresi ne zaman doluyor.</p>
        <div className="pax-hero-stats" style={{ marginTop: 12, gap: 8 }}>
          <div className="pax-hero-stat" style={heroStat}><div className="pax-hero-stat-label">Müşterideki Cihaz</div><div className="pax-hero-stat-value">{active.length}</div></div>
          <div className="pax-hero-stat" style={heroStat}><div className="pax-hero-stat-label">Müşteri Sayısı</div><div className="pax-hero-stat-value">{byCustomer.length}</div></div>
          <div className="pax-hero-stat" style={heroStat}><div className="pax-hero-stat-label">Süresi Geçen</div><div className="pax-hero-stat-value">{overdueCount}</div></div>
          <div className="pax-hero-stat" style={heroStat}><div className="pax-hero-stat-label">15 Gün İçinde Dolacak</div><div className="pax-hero-stat-value">{soonCount}</div></div>
        </div>
        <div style={{ position: 'relative', zIndex: 1, display: 'flex', gap: 10, marginTop: 14, flexWrap: 'wrap' }}>
          {canCreate ? <button type="button" onClick={() => void openCreate()} style={heroButton}>+ Konsinye Cihaz</button> : null}
          <button type="button" onClick={() => void exportExcel()} style={heroButton} disabled={!filtered.length}>Excel</button>
        </div>
      </div>

      {msg ? <div style={{ ...surface, borderColor: 'var(--chip-gold-bd)', background: 'var(--chip-gold-bg)', color: 'var(--chip-gold-color)', fontWeight: 700 }}>{msg}</div> : null}

      <div style={{ display: 'grid', gap: 14, gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))' }}>
        <GroupTable title="Müşteri Bazında" first="Müşteri" rows={byCustomer} onPick={(label) => { setQ(label); setStatus('active'); }} />
        <GroupTable title="Model Bazında" first="Model" rows={byModel} onPick={(label) => { setQ(label); setStatus('active'); }} />
      </div>

      <section style={surface}>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Müşteri, model, seri no, kişi ara" style={{ ...inputStyle, flex: '1 1 240px', width: 'auto' }} />
          <select value={status} onChange={(e) => setStatus(e.target.value as '' | ConsignmentStatus)} style={{ ...inputStyle, width: 180 }}>
            <option value="active">Müşteride</option>
            <option value="returned">İade alınanlar</option>
            <option value="sold">Satışa dönenler</option>
            <option value="">Tümü</option>
          </select>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 13, color: 'var(--text-2)', whiteSpace: 'nowrap' }}>
            <input type="checkbox" checked={onlyDue} onChange={(e) => setOnlyDue(e.target.checked)} /> Süresi geçen / dolmak üzere
          </label>
          <button type="button" onClick={() => void load()} style={ghostButton} disabled={loading}>{loading ? 'Yükleniyor…' : 'Yenile'}</button>
        </div>
      </section>

      <section style={{ ...surface, padding: 0, overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 980 }}>
          <thead>
            <tr style={{ borderBottom: '1px solid var(--border)' }}>
              {['Müşteri', 'Cihaz', 'Modeller', 'İlgili Kişi', 'En Yakın Bitiş', 'Durum', ''].map((h, i) => <th key={i} style={tableHead}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {customerGroups.length ? customerGroups.map((g) => {
              const isOpen = expanded.has(g.id);
              return (
                <Fragment key={g.id}>
                  <tr style={{ borderBottom: '1px solid var(--border)', cursor: 'pointer' }} onClick={() => toggle(g.id)}>
                    <td style={tableCell}><div style={{ fontWeight: 700 }}>{g.musteri}</div>{g.sorumlu ? <div style={hintStyle}>{g.sorumlu}</div> : null}</td>
                    <td style={tableCell}>
                      <div style={{ fontWeight: 800, fontSize: 16 }}>{g.rows.length} <span style={{ ...hintStyle, fontWeight: 700 }}>cihaz</span></div>
                      {g.open !== g.rows.length ? <div style={hintStyle}>{g.open} müşteride</div> : null}
                    </td>
                    <td style={tableCell}>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        {g.models.map(([m, n]) => (
                          <span key={m} style={{ ...pillBase, ...pillMuted, minHeight: 26, fontWeight: 700, gap: 6 }}>
                            {m}<b style={{ background: 'var(--card)', borderRadius: 999, padding: '0 7px', fontWeight: 800 }}>{n}</b>
                          </span>
                        ))}
                      </div>
                    </td>
                    <td style={tableCell}>
                      <div>{g.contact?.contact_name || '—'}</div>
                      {g.contact?.contact_gsm ? <a href={`tel:${gsmDigits(g.contact.contact_gsm)}`} onClick={(e) => e.stopPropagation()} style={{ ...hintStyle, color: 'inherit' }}>{formatGsm(g.contact.contact_gsm)}</a> : null}
                    </td>
                    <td style={tableCell}>{g.nearest ? <DueCell row={g.nearest} today={today} /> : <span style={hintStyle}>—</span>}</td>
                    <td style={tableCell}>
                      <GroupStatus rows={g.rows} />
                    </td>
                    <td style={{ ...tableCell, textAlign: 'right', fontWeight: 800, color: 'var(--text-2)' }}>{isOpen ? '▲' : '▼'}</td>
                  </tr>
                  {isOpen ? (
                    <tr style={{ borderBottom: '1px solid var(--border)' }}>
                      <td colSpan={7} style={{ padding: '0 12px 12px 28px', background: 'var(--surface-2)' }}>
                        {canEdit && g.open > 1 ? (
                          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', padding: '10px 0 4px' }}>
                            <span style={{ ...hintStyle, alignSelf: 'center', marginRight: 'auto' }}>Müşterideki {g.open} cihazın hepsi için:</span>
                            <button type="button" onClick={() => void closeRows(g.rows, 'returned', g.id)} style={ghostButton} disabled={Boolean(busyId)}>Tümünü Geri Al</button>
                            <button type="button" onClick={() => void closeRows(g.rows, 'sold', g.id)} style={ghostButton} disabled={Boolean(busyId)}>Tümünü Satışa Çevir</button>
                          </div>
                        ) : null}
                        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                          <thead>
                            <tr>{['Model', 'Seri No', 'Konsinye Tarihi', 'Süre', 'Bitiş', 'Durum', ''].map((h, i) => <th key={i} style={tableHead}>{h}</th>)}</tr>
                          </thead>
                          <tbody>
                            {g.rows.map((row) => (
                              <tr key={row.id} style={{ borderTop: '1px solid var(--border)' }}>
                                <td style={tableCell}>{row.model}</td>
                                <td style={{ ...tableCell, fontFamily: 'ui-monospace, monospace' }}>{row.serial_no || <span style={hintStyle}>—</span>}</td>
                                <td style={tableCell}>{fmtDate(row.consignment_date)}</td>
                                <td style={tableCell}>{row.duration_days} gün</td>
                                <td style={tableCell}><DueCell row={row} today={today} /></td>
                                <td style={tableCell}>
                                  <span style={{ ...pillBase, ...(row.status === 'active' ? pillOk : pillMuted) }}>{CONSIGNMENT_STATUS_LABEL[row.status]}</span>
                                  {row.closed_date ? <div style={hintStyle}>{fmtDate(row.closed_date)}</div> : null}
                                </td>
                                <td style={{ ...tableCell, textAlign: 'right', whiteSpace: 'nowrap' }}>
                                  {canEdit && row.status === 'active' ? (
                                    <>
                                      <button type="button" onClick={() => void closeRows([row], 'returned', row.id)} style={{ ...ghostButton, marginRight: 6 }} disabled={Boolean(busyId)}>Geri Al</button>
                                      <button type="button" onClick={() => void closeRows([row], 'sold', row.id)} style={{ ...ghostButton, marginRight: 6 }} disabled={Boolean(busyId)}>Satışa Çevir</button>
                                    </>
                                  ) : null}
                                  {canEdit ? <button type="button" onClick={() => openEdit(row)} style={ghostButton}>Düzenle</button> : null}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              );
            }) : (
              <tr><td colSpan={7} style={{ ...tableCell, textAlign: 'center', color: 'var(--text-3)', padding: 24 }}>{loading ? 'Yükleniyor…' : 'Kayıt yok.'}</td></tr>
            )}
          </tbody>
        </table>
      </section>

      {form ? (
        <div style={modalBackdrop} onClick={() => !saving && setForm(null)}>
          <div style={modalCard} onClick={(e) => e.stopPropagation()}>
            <h2 style={{ margin: '0 0 10px', fontSize: 20 }}>{form.id ? 'Konsinye Kaydı Düzenle' : 'Konsinye Cihaz Ekle'}</h2>
            {form.id ? (
              <div style={fieldStyle}><span style={labelStyle}>Müşteri</span><div style={{ fontWeight: 700 }}>{rows.find((r) => r.id === form.id)?.musteri}</div></div>
            ) : (
              <label style={fieldStyle}>
                <span style={labelStyle}>Müşteri</span>
                <select value={form.customer_id} onChange={(e) => setForm({ ...form, customer_id: e.target.value })} style={inputStyle}>
                  <option value="">Seçin…</option>
                  {(customers ?? []).map((c) => <option key={c.id} value={c.id}>{c.musteri}</option>)}
                </select>
              </label>
            )}
            {form.id ? (
              <>
                <label style={fieldStyle}>
                  <span style={labelStyle}>Model</span>
                  <ModelSelect value={form.model} models={modelGroups} onChange={(model) => setForm({ ...form, model })} />
                </label>
                <label style={fieldStyle}>
                  <span style={labelStyle}>Seri No</span>
                  <input value={form.serials} onChange={(e) => setForm({ ...form, serials: e.target.value })} style={{ ...inputStyle, fontFamily: 'ui-monospace, monospace' }} maxLength={80} required />
                </label>
              </>
            ) : (
              <div style={{ ...fieldStyle, gap: 10 }}>
                <span style={labelStyle}>Ürünler</span>
                {form.items.map((line, index) => {
                  const count = lineSerials(line).length;
                  return (
                    <div key={index} style={{ border: '1px solid var(--border)', borderRadius: 12, padding: 10, display: 'grid', gap: 8 }}>
                      <div style={{ display: 'grid', gap: 8, gridTemplateColumns: '1fr auto auto', alignItems: 'center' }}>
                        <ModelSelect value={line.model} models={modelGroups} onChange={(model) => setLine(index, { model })} />
                        <span style={{ ...pillBase, ...(count ? pillOk : pillMuted) }} title="Adet = girilen seri no sayısı">{count} adet</span>
                        {form.items.length > 1
                          ? <button type="button" onClick={() => setForm({ ...form, items: form.items.filter((_, i) => i !== index) })} style={ghostButton} title="Kalemi kaldır">✕</button>
                          : <span />}
                      </div>
                      <SerialInput
                        line={line}
                        used={usedSerials}
                        onChange={(patch) => setLine(index, patch)}
                      />
                    </div>
                  );
                })}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                  <button type="button" onClick={() => setForm({ ...form, items: [...form.items, emptyLine()] })} style={ghostButton}>+ Ürün Ekle</button>
                  <span style={{ fontWeight: 800 }}>Toplam {totalQty} cihaz</span>
                </div>
              </div>
            )}
            <div style={{ display: 'grid', gap: 10, gridTemplateColumns: '1fr 1fr' }}>
              <label style={fieldStyle}>
                <span style={labelStyle}>Konsinye Tarihi</span>
                <input type="date" value={form.consignment_date} onChange={(e) => setForm({ ...form, consignment_date: e.target.value })} style={inputStyle} />
              </label>
              <label style={fieldStyle}>
                <span style={labelStyle}>Konsinye Süresi (gün)</span>
                <input type="number" min={1} max={3650} value={form.duration_days} onChange={(e) => setForm({ ...form, duration_days: e.target.value })} style={inputStyle} />
              </label>
              <label style={fieldStyle}>
                <span style={labelStyle}>İlgili Kişi</span>
                <input value={form.contact_name} onChange={(e) => setForm({ ...form, contact_name: e.target.value })} style={inputStyle} maxLength={120} />
              </label>
              <label style={fieldStyle}>
                <span style={labelStyle}>İlgili Kişi GSM</span>
                <input
                  // "05" sabit önek: silinemez; yalnız "05" kalırsa alan boş sayılır.
                  value={formatGsm(form.contact_gsm) || '05'}
                  onChange={(e) => {
                    let d = gsmDigits(e.target.value);
                    if (!d.startsWith('05')) d = `05${d.replace(/^0?5?/, '')}`.slice(0, 11);
                    setForm({ ...form, contact_gsm: d === '05' ? '' : d });
                  }}
                  onFocus={(e) => { const el = e.currentTarget; requestAnimationFrame(() => el.setSelectionRange(el.value.length, el.value.length)); }}
                  inputMode="tel" autoComplete="tel" style={inputStyle} placeholder="05xx xxx xx xx"
                />
              </label>
            </div>
            {form.id ? (
              <label style={fieldStyle}>
                <span style={labelStyle}>Durum</span>
                <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as ConsignmentStatus })} style={inputStyle}>
                  {(Object.keys(CONSIGNMENT_STATUS_LABEL) as ConsignmentStatus[]).map((s) => <option key={s} value={s}>{CONSIGNMENT_STATUS_LABEL[s]}</option>)}
                </select>
              </label>
            ) : null}
            <label style={fieldStyle}>
              <span style={labelStyle}>Not</span>
              <input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} style={inputStyle} />
            </label>
            {formErr ? <div style={{ color: 'var(--chip-red-color, #b91c1c)', fontWeight: 700, marginBottom: 8 }}>{formErr}</div> : null}
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
              <button type="button" onClick={() => setForm(null)} style={ghostButton} disabled={saving}>Vazgeç</button>
              <button type="button" onClick={() => void save()} style={primaryButton} disabled={saving}>{saving ? 'Kaydediliyor…' : 'Kaydet'}</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

// Müşteri satırı durumu: hepsi aynıysa tek etiket ("Müşteride"), karışıksa durum başına adet.
function GroupStatus({ rows }: { rows: ConsignmentRow[] }) {
  const counts = new Map<ConsignmentStatus, number>();
  for (const r of rows) counts.set(r.status, (counts.get(r.status) ?? 0) + 1);
  const entries = [...counts];
  if (entries.length === 1) {
    const [s] = entries[0];
    return <span style={{ ...pillBase, ...(s === 'active' ? pillOk : pillMuted) }}>{CONSIGNMENT_STATUS_LABEL[s]}</span>;
  }
  return (
    <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
      {entries.map(([s, n]) => (
        <span key={s} style={{ ...pillBase, ...(s === 'active' ? pillOk : pillMuted), minHeight: 22, fontSize: 11 }}>{n} {CONSIGNMENT_STATUS_LABEL[s]}</span>
      ))}
    </div>
  );
}

function DueCell({ row, today }: { row: ConsignmentRow; today: string }) {
  const state = dueState(row, today);
  const left = daysLeft(row.due_date, today);
  return (
    <>
      <div>{fmtDate(row.due_date)}</div>
      {state === 'closed' ? null : (
        <span style={{ ...pillBase, ...(state === 'overdue' ? pillBad : state === 'soon' ? pillWarn : pillOk), minHeight: 22, fontSize: 11 }}>
          {left < 0 ? `${-left} gün geçti` : left === 0 ? 'Bugün doluyor' : `${left} gün kaldı`}
        </span>
      )}
    </>
  );
}

// Seri no etiket girişi: Enter / boşluk / virgül ile ekle, çoklu yapıştır, ✕ ile sil, boşken Backspace son etiketi siler.
function SerialInput({ line, used, onChange }: { line: ItemLine; used: Set<string>; onChange: (patch: Partial<ItemLine>) => void }) {
  const [dupes, setDupes] = useState<string[]>([]);
  function commit(text: string, keepTail: boolean) {
    const parts = text.split(/[\s,;]+/);
    const tail = keepTail ? parts.pop() ?? '' : '';
    const seen = new Set(used);
    const added: string[] = [];
    const skipped: string[] = [];
    for (const raw of parts) {
      const serial = raw.trim().slice(0, 80);
      if (!serial) continue;
      const key = serial.toLocaleUpperCase('tr');
      if (seen.has(key)) { skipped.push(serial); continue; }
      seen.add(key);
      added.push(serial);
    }
    setDupes(skipped);
    onChange({ serials: [...line.serials, ...added], draft: tail });
  }
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <div style={{ ...inputStyle, minHeight: 46, height: 'auto', padding: 6, display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        {line.serials.map((serial, i) => (
          <span key={serial} style={{ ...pillBase, ...pillMuted, minHeight: 28, gap: 6, fontFamily: 'ui-monospace, monospace' }}>
            {serial}
            <button
              type="button"
              onClick={() => onChange({ serials: line.serials.filter((_, j) => j !== i) })}
              style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'inherit', padding: 0, fontSize: 13 }}
              aria-label={`${serial} sil`}
            >✕</button>
          </span>
        ))}
        <input
          value={line.draft}
          onChange={(e) => (/[\s,;]/.test(e.target.value) ? commit(e.target.value, true) : onChange({ draft: e.target.value }))}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); commit(line.draft, false); }
            else if (e.key === 'Backspace' && !line.draft && line.serials.length) onChange({ serials: line.serials.slice(0, -1) });
          }}
          onBlur={() => line.draft.trim() && commit(line.draft, false)}
          placeholder={line.serials.length ? 'Seri no ekle…' : 'Seri no okutun / yazın, Enter'}
          style={{ flex: '1 1 160px', minWidth: 120, border: 'none', outline: 'none', background: 'transparent', color: 'var(--text)', fontFamily: 'ui-monospace, monospace', fontSize: 14, minHeight: 30 }}
        />
      </div>
      <span style={hintStyle}>
        {dupes.length ? `Zaten eklenmiş, atlandı: ${dupes.join(', ')}` : 'Enter, boşluk veya virgül ile ekleyin. Excel / barkod okuyucudan toplu yapıştırabilirsiniz.'}
      </span>
    </div>
  );
}

// Model yalnız Ürün & Fiyat Yönetimi kataloğundan seçilir; eski kayıttaki katalog dışı model korunur.
const PHYSICAL_TYPES = ['device', 'peripheral', 'bundle'];
const TYPE_LABEL: Record<string, string> = { device: 'Cihazlar', peripheral: 'Çevre Birimleri', bundle: 'Setler' };
type ModelGroup = { type: string; names: string[] };

function ModelSelect({ value, models, onChange }: { value: string; models: ModelGroup[]; onChange: (model: string) => void }) {
  const known = models.some((g) => g.names.includes(value));
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} style={inputStyle} aria-label="Model">
      <option value="">Model seçin…</option>
      {value && !known ? <option value={value}>{value}</option> : null}
      {models.map((g) => (
        <optgroup key={g.type} label={TYPE_LABEL[g.type] ?? g.type}>
          {g.names.map((m) => <option key={m} value={m}>{m}</option>)}
        </optgroup>
      ))}
    </select>
  );
}

function GroupTable({ title, first, rows, onPick }: { title: string; first: string; rows: { key: string; label: string; active: number; overdue: number }[]; onPick: (label: string) => void }) {
  return (
    <section style={{ ...surface, padding: 0, maxHeight: 340, overflowY: 'auto' }}>
      <div style={{ padding: '12px 14px', fontWeight: 800 }}>{title}</div>
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead><tr style={{ borderBottom: '1px solid var(--border)' }}><th style={tableHead}>{first}</th><th style={{ ...tableHead, textAlign: 'right' }}>Adet</th><th style={{ ...tableHead, textAlign: 'right' }}>Süresi Geçen</th></tr></thead>
        <tbody>
          {rows.length ? rows.map((g) => (
            <tr key={g.key} style={{ borderBottom: '1px solid var(--border)', cursor: 'pointer' }} onClick={() => onPick(g.label)} title="Listede filtrele">
              <td style={tableCell}>{g.label}</td>
              <td style={{ ...tableCell, textAlign: 'right', fontWeight: 800 }}>{g.active}</td>
              <td style={{ ...tableCell, textAlign: 'right', color: g.overdue ? 'var(--chip-red-color, #b91c1c)' : 'var(--text-3)' }}>{g.overdue || '—'}</td>
            </tr>
          )) : <tr><td colSpan={3} style={{ ...tableCell, color: 'var(--text-3)' }}>Müşteride cihaz yok.</td></tr>}
        </tbody>
      </table>
    </section>
  );
}

const surface: CSSProperties = { background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 14, padding: 14, boxShadow: 'var(--shadow)' };
const heroStat: CSSProperties = { padding: '9px 12px', borderRadius: 12 };
const heroButton: CSSProperties = { display: 'inline-flex', alignItems: 'center', minHeight: 40, padding: '0 14px', borderRadius: 12, background: 'rgba(255,255,255,0.12)', border: '1px solid rgba(255,255,255,0.2)', color: 'white', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', fontSize: 14 };
const primaryButton: CSSProperties = { minHeight: 42, padding: '0 16px', borderRadius: 14, background: '#0e6fc7', color: '#fff', border: 'none', fontWeight: 800, fontFamily: 'inherit', cursor: 'pointer' };
const ghostButton: CSSProperties = { minHeight: 38, padding: '0 14px', borderRadius: 12, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontWeight: 700, fontFamily: 'inherit', cursor: 'pointer' };
const inputStyle: CSSProperties = { minHeight: 42, borderRadius: 14, border: '1px solid var(--border)', padding: '0 12px', background: 'var(--surface)', color: 'var(--text)', fontFamily: 'inherit', fontSize: 14, width: '100%' };
const tableHead: CSSProperties = { textAlign: 'left', padding: '9px 12px', color: 'var(--text-2)', fontWeight: 700, fontSize: 11, letterSpacing: '.06em', textTransform: 'uppercase' };
const tableCell: CSSProperties = { padding: '9px 12px', verticalAlign: 'middle', color: 'var(--text)', fontSize: 13 };
const pillBase: CSSProperties = { display: 'inline-flex', alignItems: 'center', minHeight: 28, padding: '0 10px', borderRadius: 999, fontWeight: 800, fontSize: 12, border: '1px solid transparent' };
const pillOk: CSSProperties = { background: 'var(--chip-green-bg)', color: 'var(--chip-green-color)', borderColor: 'var(--chip-green-bd)' };
const pillMuted: CSSProperties = { background: 'var(--surface-2)', color: 'var(--text-2)', borderColor: 'var(--border)' };
const pillWarn: CSSProperties = { background: 'var(--chip-gold-bg)', color: 'var(--chip-gold-color)', borderColor: 'var(--chip-gold-bd)' };
const pillBad: CSSProperties = { background: 'var(--chip-red-bg, #fee2e2)', color: 'var(--chip-red-color, #b91c1c)', borderColor: 'var(--chip-red-bd, #fecaca)' };
const modalBackdrop: CSSProperties = { position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.55)', display: 'grid', placeItems: 'center', padding: 16, zIndex: 50 };
const modalCard: CSSProperties = { ...surface, width: 'min(600px, 100%)', maxWidth: '100%', maxHeight: '90vh', overflowY: 'auto', display: 'grid', gap: 4 };
const fieldStyle: CSSProperties = { display: 'grid', gap: 6, marginBottom: 12 };
const labelStyle: CSSProperties = { fontWeight: 800, fontSize: 13, color: 'var(--text-2)' };
const hintStyle: CSSProperties = { color: 'var(--text-3)', fontSize: 12 };
