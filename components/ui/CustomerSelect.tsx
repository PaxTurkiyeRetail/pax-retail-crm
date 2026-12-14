'use client';

import { useMemo, useState, type CSSProperties } from 'react';

type CustomerOption = { id: string; musteri: string };

const norm = (text: string) => text.toLocaleLowerCase('tr-TR').replace(/\s+/g, ' ').trim();

/**
 * Aranabilir müşteri seçimi (Satış, Teklif, Konsinye): solda arama kutusu, sağda süzülmüş liste.
 * Aramada tek firma kalırsa otomatik seçilir; seçili firma süzgeçte kaybolmaz.
 */
export default function CustomerSelect({
  customers, value, onChange, style, loading = false, id,
}: {
  customers: CustomerOption[] | null | undefined;
  value: string;
  onChange: (id: string) => void;
  style?: CSSProperties;
  loading?: boolean;
  id?: string;
}) {
  const [query, setQuery] = useState('');
  const list = useMemo(() => customers ?? [], [customers]);
  const filtered = useMemo(() => {
    const q = norm(query);
    return q ? list.filter((c) => norm(c.musteri).includes(q)) : list;
  }, [list, query]);
  const selected = list.find((c) => c.id === value) ?? null;

  return (
    <div style={{ display: 'grid', gap: 6, gridTemplateColumns: 'minmax(140px, 1fr) minmax(0, 2fr)' }}>
      <input
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          const q = norm(e.target.value);
          const hits = q ? list.filter((c) => norm(c.musteri).includes(q)) : [];
          if (hits.length === 1) onChange(hits[0].id);
        }}
        placeholder={`Müşteri ara (${list.length})…`}
        style={style}
        type="search"
      />
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} style={style}>
        <option value="">{loading || !customers ? 'Yükleniyor…' : filtered.length ? `Seçin (${filtered.length})` : 'Eşleşen müşteri yok'}</option>
        {selected && !filtered.some((c) => c.id === selected.id) ? <option value={selected.id}>{selected.musteri}</option> : null}
        {filtered.map((c) => <option key={c.id} value={c.id}>{c.musteri}</option>)}
      </select>
    </div>
  );
}
