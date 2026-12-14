'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState, type DragEvent } from 'react';
import { POS_TEBLIG_OPTIONS } from '@/lib/pos-teblig';

// pos_teblig = stored firm value. conflict = firm has a sale whose pos_kind the value does not cover.
type Item = { id: string; musteri: string | null; sorumlu: string | null; pos_teblig: string | null; sale_kinds: string[]; conflict: boolean; partner: boolean };

const COLUMNS = [
  { key: '', label: 'Seçilmedi', tone: '#ef4444' },
  ...POS_TEBLIG_OPTIONS.map((o, i) => ({ key: o.value as string, label: o.label, tone: ['#0ea5e9', '#f59e0b', '#8b5cf6'][i] })),
];

export default function PosTebligBoardClient() {
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState('');
  const [q, setQ] = useState('');
  const [dragId, setDragId] = useState<string | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [busy, setBusy] = useState<Set<string>>(new Set());

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch('/api/crm/pos-teblig/list', { cache: 'no-store' });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data?.message || 'Liste alınamadı.');
        setItems(data.items ?? []);
      } catch (err) {
        setMsg(err instanceof Error ? err.message : 'Liste alınamadı.');
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const [kind, setKind] = useState<'all' | 'customer' | 'partner'>('all');
  const filtered = useMemo(() => {
    const s = q.trim().toLocaleLowerCase('tr');
    return items.filter((i) =>
      (kind === 'all' || (kind === 'partner') === i.partner) &&
      (!s || `${i.musteri ?? ''} ${i.sorumlu ?? ''}`.toLocaleLowerCase('tr').includes(s)));
  }, [items, q, kind]);

  const move = async (id: string, value: string) => {
    const item = items.find((i) => i.id === id);
    if (!item || (item.pos_teblig ?? '') === value) return;
    const prev = item;
    setItems((list) => list.map((i) => (i.id === id ? { ...i, pos_teblig: value || null, conflict: (i.sale_kinds ?? []).some((k) => !(value === 'both' || value === k)) } : i)));
    setBusy((s) => new Set(s).add(id));
    setMsg('');
    try {
      const res = await fetch('/api/crm/pos-teblig', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ musteriId: id, pos_teblig: value }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.message || 'POS tebliğ durumu kaydedilemedi.');
    } catch (err) {
      setItems((list) => list.map((i) => (i.id === id ? prev : i)));
      setMsg(`${item.musteri ?? 'Firma'}: ${err instanceof Error && err.message ? err.message : 'POS tebliğ durumu kaydedilemedi.'}`);
    } finally {
      setBusy((s) => { const n = new Set(s); n.delete(id); return n; });
    }
  };

  const onDrop = (key: string) => (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const id = e.dataTransfer.getData('text/plain') || dragId;
    setDragId(null);
    setTarget(null);
    if (id) void move(id, key);
  };

  return (
    <div className="pax-page-container" style={{ display: 'grid', gap: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <h1 style={{ margin: 0 }}>EFT-POS / 507</h1>
        <span style={{ opacity: 0.7 }}>Müşteri + iş ortağı (banka hariç). Kolon = firmaya kayıtlı seçim; tutup bırakınca değişir. {items.length} firma{items.some((i) => i.conflict) ? ` · ⚠ ${items.filter((i) => i.conflict).length} firma satışla çelişiyor` : ''}.</span>
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Firma / sorumlu ara"
          style={{ marginLeft: 'auto', minWidth: 240, padding: '8px 10px', borderRadius: 8, border: '1px solid #cbd5e1' }}
        />
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        {([['all', 'Tümü'], ['customer', 'Müşteri'], ['partner', 'İş Ortağı']] as const).map(([k, l]) => (
          <button key={k} type="button" onClick={() => setKind(k)}
            style={{ padding: '6px 12px', borderRadius: 999, border: '1px solid #cbd5e1', fontWeight: 700, cursor: 'pointer',
              background: kind === k ? '#0f172a' : '#fff', color: kind === k ? '#fff' : '#0f172a' }}>
            {l} ({items.filter((i) => k === 'all' || (k === 'partner') === i.partner).length})
          </button>
        ))}
      </div>
      {q.trim() ? (
        <div style={{ border: '1px solid #e2e8f0', borderRadius: 10, padding: 10, background: '#f8fafc', display: 'grid', gap: 4, maxHeight: 220, overflowY: 'auto' }}>
          <b>Arama sonucu: {filtered.length} firma</b>
          {filtered.slice(0, 50).map((i) => {
            const col = COLUMNS.find((c) => c.key === (i.pos_teblig ?? '')) ?? COLUMNS[0];
            return (
              <div key={i.id} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
                <span style={{ minWidth: 110, fontWeight: 800, color: col.tone }}>→ {col.label}</span>
                <span style={{ fontWeight: 700 }}>{i.musteri}</span>
                {i.partner ? <span style={{ fontSize: 10, opacity: 0.7 }}>İŞ ORTAĞI</span> : null}
                {i.conflict ? <span title="Satış türü bu seçimle çelişiyor" style={{ fontSize: 11, color: '#b45309' }}>⚠ satış: {i.sale_kinds.map((k) => (k === 'vuk507' ? '507' : 'EFT-POS')).join(', ')}</span> : null}
              </div>
            );
          })}
        </div>
      ) : null}
      {msg ? <div style={{ color: '#b91c1c', fontWeight: 700 }}>{msg}</div> : null}
      {loading ? <div>Yükleniyor…</div> : (
        <div style={{ display: 'grid', gridTemplateColumns: `repeat(${COLUMNS.length}, minmax(220px, 1fr))`, gap: 12, alignItems: 'start' }}>
          {COLUMNS.map((col) => {
            const list = filtered.filter((i) => (i.pos_teblig ?? '') === col.key);
            const active = target === col.key && dragId !== null;
            return (
              <div
                key={col.key || 'none'}
                onDragOver={(e) => { if (dragId) { e.preventDefault(); if (target !== col.key) setTarget(col.key); } }}
                onDragLeave={() => setTarget((t) => (t === col.key ? null : t))}
                onDrop={onDrop(col.key)}
                style={{
                  border: `2px ${active ? 'dashed' : 'solid'} ${active ? col.tone : '#e2e8f0'}`,
                  borderRadius: 12,
                  background: active ? `${col.tone}14` : '#fff',
                  padding: 10,
                  minHeight: 300,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 800, color: col.tone, marginBottom: 8 }}>
                  <span>{col.label}</span>
                  <span>{list.length}</span>
                </div>
                <div style={{ display: 'grid', gap: 6, maxHeight: '70vh', overflowY: 'auto' }}>
                  {list.map((i) => (
                    <div
                      key={i.id}
                      draggable={!busy.has(i.id)}
                      onDragStart={(e) => { e.dataTransfer.setData('text/plain', i.id); e.dataTransfer.effectAllowed = 'move'; setDragId(i.id); }}
                      onDragEnd={() => { setDragId(null); setTarget(null); }}
                      style={{
                        padding: '6px 8px',
                        borderRadius: 8,
                        border: '1px solid #e2e8f0',
                        borderLeft: `4px solid ${col.tone}`,
                        background: '#f8fafc',
                        cursor: 'grab',
                        opacity: busy.has(i.id) || dragId === i.id ? 0.5 : 1,
                        fontSize: 13,
                      }}
                    >
                      <Link href={`/crm/${i.id}`} target="_blank" draggable={false} style={{ fontWeight: 700, color: 'inherit', textDecoration: 'none' }}>
                        {i.musteri || '—'}
                      </Link>
                      {i.partner ? <span style={{ marginLeft: 6, fontSize: 10, fontWeight: 800, padding: '1px 5px', borderRadius: 6, background: '#e0e7ff', color: '#3730a3' }}>İŞ ORTAĞI</span> : null}
                      {i.conflict ? <span title={`Satış türü: ${i.sale_kinds.map((k) => (k === 'vuk507' ? '507' : 'EFT-POS')).join(', ')} — bu kolonla çelişiyor`} style={{ marginLeft: 6, fontSize: 10, fontWeight: 800, padding: '1px 5px', borderRadius: 6, background: '#fef3c7', color: '#92400e' }}>⚠</span> : null}
                      {i.sorumlu ? <div style={{ opacity: 0.65, fontSize: 12 }}>{i.sorumlu}</div> : null}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
