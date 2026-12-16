'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import type { CSSProperties } from 'react';
// Inline SVG icons — no lucide dependency
const _svg = { fill: 'none', stroke: 'currentColor', strokeWidth: '1.75', strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
type IconProps = { size?: number; strokeWidth?: number; style?: CSSProperties };
function ChevronDown({ size = 16, strokeWidth = 1.75, style }: IconProps) { return <svg width={size} height={size} viewBox="0 0 24 24" {..._svg} strokeWidth={strokeWidth} style={style}><polyline points="6 9 12 15 18 9"/></svg>; }
function Filter({ size = 16, strokeWidth = 1.75, style }: IconProps) { return <svg width={size} height={size} viewBox="0 0 24 24" {..._svg} strokeWidth={strokeWidth} style={style}><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/></svg>; }
function Plus({ size = 16, strokeWidth = 1.75, style }: IconProps) { return <svg width={size} height={size} viewBox="0 0 24 24" {..._svg} strokeWidth={strokeWidth} style={style}><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>; }
import { uniqueOptions, sumPhaseRange } from '@/lib/utils';
import { FilterBar, FilterSelectField } from '@/components/filters/FilterBar';
import { useUrlFilters } from '@/lib/filters/use-url-filters';
import type { FilterOption, PageFilterConfig } from '@/lib/filters/schema';
import { DEPARTMENT_LABELS, type Department } from '@/lib/departments';
import { resolveOwner } from '@/lib/reports/owner-filter';
import CustomersHero from '@/components/crm/CustomersHero';
import { CUSTOMER_NAME_MAX, HAVUZ_ACCOUNT_NAME } from '@/lib/crm';
import { PSEUDO_OWNERS } from '@/lib/reports/live-board-shared';

// Kişi hesabı olmayan grup sahipleri (Havuz ayrı seçenek): Account Atama ile aynı liste.
const GROUP_OWNERS: readonly string[] = PSEUDO_OWNERS.filter((name) => name !== HAVUZ_ACCOUNT_NAME);
import { isBusinessPartnerSector, resolveCustomerTypeForSector } from '@/lib/report-only-customers';
import { presentKunyeStatus } from '@/lib/kunye';
import { customerStatusTone, deriveCustomerSegmentation, managementTypeTone } from '@/lib/customer-segmentation';
import { appToast } from '@/lib/app-toast';
import { normalizePageSize, PAGE_SIZE_OPTIONS } from '@/lib/ui-pagination';
import { POS_TEBLIG_OPTIONS, posTebligLabel } from '@/lib/pos-teblig';

type CrmRow = {
  musteri_id: string;
  musteri: string;
  sektor: string | null;
  entegrasyon_tipi: string | null;
  sorumlu: string | null;
  aktif_faz_no: number | null;
  aktif_faz_adi: string | null;
  son_kalinan_faz_no?: number | null;
  son_kalinan_faz_adi?: string | null;
  son_kalinan_faz_durumu?: string | null;
  son_kalinan_faz_tarihi?: string | null;
  kasa_firmasi?: string | null;
  kunye_durumu?: string | null;
  report_only?: boolean;
  owner_user_id?: string | null;
  satis_olasiligi?: string | null;
  customer_type?: string | null;
  pipeline_policy?: string | null;
  is_kolu?: string | null;
  pos_teblig?: string | null;
};

type Me = { id: string; email: string; full_name: string | null; role: string; permissions?: string[] };
type AllowedUser = { id: string; email: string; full_name: string | null; role: string; is_active: boolean };
type CatalogOption = { label: string; value: string };
type OrganizationRelation = { role_key: 'customer' | 'business_partner'; subtype: string | null; is_active: boolean };
type ModalMode = 'create' | 'edit';
type SummaryItem = { label: string; value: number };
type StatsPayload = {
  total: number;
  sectors: number;
  kasaFirmasi: number;
  accounts: number;
  kunyeVar: number;
  kunyeYok: number;
  kunyeEksik: number;
  entegrasyonYapisi: number;
  byPhase: SummaryItem[];
  byOwner: SummaryItem[];
  bySector: SummaryItem[];
};
type FilterOptions = {
  ownerOptions: string[];
  sectorOptions: string[];
  integrationOptions: string[];
  kasaOptions: string[];
  phaseOptions: string[];
  sectorCatalogOptions: CatalogOption[];
  integrationCatalogOptions: CatalogOption[];
  salesProbabilityOptions: CatalogOption[];
  customerTypeOptions: CatalogOption[];
  pipelinePolicyOptions: CatalogOption[];
  isKoluOptions: CatalogOption[];
  verticalSectorValues: string[];
  defaultPageSize: number;
};
type PhaseBucket = { key: string; label: string; range: string; value: number; tone: string; filterValue: string };
const KUNYE_OPTIONS: FilterOption[] = [
  { value: 'Tamam', label: 'Tamam' },
  { value: 'Eksik', label: 'Eksik' },
  { value: 'Yok', label: 'Yok' },
];

// Faz kartlarıyla aynı aralıklar (buildPhaseBuckets).
const PHASE_BUCKET_OPTIONS: FilterOption[] = [
  { value: '1-4', label: 'Fırsat İlk Temas (Faz 1–4)' },
  { value: '5-9', label: 'Analiz + Sunumlar (Faz 5–9)' },
  { value: '10-14', label: 'Business (Faz 10–14)' },
  { value: '15-23', label: 'Operasyon (Faz 15–23)' },
  { value: '24-25', label: 'Yayılım (Faz 24–25)' },
];

/** FilterBar dışı sayfa filtreleri (merkezi şemada anahtar yok) — URL'de saklanır. */
const EXTRA_FILTER_KEYS = ['sector', 'integration', 'kasa', 'pos'] as const;
type ExtraFilterKey = (typeof EXTRA_FILTER_KEYS)[number];

const EMPTY_STATS: StatsPayload = {
  total: 0,
  sectors: 0,
  kasaFirmasi: 0,
  accounts: 0,
  kunyeVar: 0,
  kunyeYok: 0,
  kunyeEksik: 0,
  entegrasyonYapisi: 0,
  byPhase: [],
  byOwner: [],
  bySector: [],
};

const EMPTY_OPTIONS: FilterOptions = {
  ownerOptions: [],
  sectorOptions: [],
  integrationOptions: [],
  kasaOptions: [],
  phaseOptions: [],
  sectorCatalogOptions: [],
  integrationCatalogOptions: [],
  salesProbabilityOptions: [],
  customerTypeOptions: [],
  pipelinePolicyOptions: [],
  isKoluOptions: [],
  verticalSectorValues: [],
  defaultPageSize: 25,
};

// Rozet renkleri globals.css'teki chip token'larından gelir: her iki temada
// tanımlı oldukları için koyu temada da kendi zemininde okunur kalırlar
// (sabit açık renkler koyu ekranda "çıkartma" gibi duruyordu).
function statusTone(status?: string | null) {
  if (status === 'Var' || status === 'Tamam') {
    return { background: 'var(--chip-green-bg)', color: 'var(--chip-green-color)', border: '1px solid var(--chip-green-bd)' };
  }
  if (status === 'Eksik') {
    return { background: 'var(--chip-gold-bg)', color: 'var(--chip-gold-color)', border: '1px solid var(--chip-gold-bd)' };
  }
  return { background: 'var(--chip-gray-bg)', color: 'var(--chip-gray-color)', border: '1px solid var(--chip-gray-bd)' };
}


function buildPhaseBuckets(items: SummaryItem[]): PhaseBucket[] {
  return [
    {
      key: 'lead',
      label: 'Fırsat İlk Temas',
      range: 'Faz 1-4',
      value: sumPhaseRange(items, 1, 4),
      filterValue: '1-4',
      tone: 'linear-gradient(135deg, #f3e8ff 0%, #e3f2fd 100%)',
    },
    {
      key: 'contact',
      label: 'Analiz + Sunumlar',
      range: 'Faz 5-9',
      value: sumPhaseRange(items, 5, 9),
      filterValue: '5-9',
      tone: 'linear-gradient(135deg, #e0f2fe 0%, #dbeafe 100%)',
    },
    {
      key: 'opportunity',
      label: 'Business',
      range: 'Faz 10-14',
      value: sumPhaseRange(items, 10, 14),
      filterValue: '10-14',
      tone: 'linear-gradient(135deg, #fef3c7 0%, #fde68a 100%)',
    },
    {
      key: 'pilot',
      label: 'Operasyon',
      range: 'Faz 15-23',
      value: sumPhaseRange(items, 15, 23),
      filterValue: '15-23',
      tone: 'linear-gradient(135deg, #ffe4e6 0%, #fecdd3 100%)',
    },
    {
      key: 'rollout',
      label: 'Yayılım',
      range: 'Faz 24-25',
      value: sumPhaseRange(items, 24, 25),
      filterValue: '24-25',
      tone: 'linear-gradient(135deg, #dcfce7 0%, #bbf7d0 100%)',
    },
  ];
}

function getPhaseMeta(phaseNo: number | null | undefined) {
  if (phaseNo != null && phaseNo >= 1 && phaseNo <= 4) {
    return { label: 'Fırsat İlk Temas', style: { background: 'var(--chip-violet-bg)', color: 'var(--chip-violet-color)', border: '1px solid var(--chip-violet-bd)' } };
  }
  if (phaseNo != null && phaseNo >= 5 && phaseNo <= 9) {
    return { label: 'Analiz + Sunumlar', style: { background: 'var(--chip-indigo-bg)', color: 'var(--chip-indigo-color)', border: '1px solid var(--chip-indigo-bd)' } };
  }
  if (phaseNo != null && phaseNo >= 10 && phaseNo <= 14) {
    return { label: 'Business', style: { background: 'var(--chip-gold-bg)', color: 'var(--chip-gold-color)', border: '1px solid var(--chip-gold-bd)' } };
  }
  if (phaseNo != null && phaseNo >= 15 && phaseNo <= 23) {
    return { label: 'Operasyon', style: { background: 'var(--chip-red-bg)', color: 'var(--chip-red-color)', border: '1px solid var(--chip-red-bd)' } };
  }
  if (phaseNo != null && phaseNo >= 24 && phaseNo <= 25) {
    return { label: 'Yayılım', style: { background: 'var(--chip-green-bg)', color: 'var(--chip-green-color)', border: '1px solid var(--chip-green-bd)' } };
  }
  return { label: 'Faz Yok', style: { background: 'var(--chip-gray-bg)', color: 'var(--chip-gray-color)', border: '1px solid var(--chip-gray-bd)' } };
}


function getDisplayedPhase(row: CrmRow) {
  if (row.son_kalinan_faz_no != null) {
    return {
      phaseNo: row.son_kalinan_faz_no,
      phaseName: row.son_kalinan_faz_adi ?? row.aktif_faz_adi ?? null,
      phaseStatus: row.son_kalinan_faz_durumu ?? null,
      isLastStayed: true,
    };
  }

  return {
    phaseNo: row.aktif_faz_no,
    phaseName: row.aktif_faz_adi ?? null,
    phaseStatus: null,
    isLastStayed: false,
  };
}

export default function CrmCustomersClient({ ownerOptions, allowedDepartments }: {
  ownerOptions: FilterOption[];
  allowedDepartments: Department[] | null;
}) {
  const [rows, setRows] = useState<CrmRow[]>([]);
  const [me, setMe] = useState<Me | null>(null);
  const [allowed, setAllowed] = useState<AllowedUser[]>([]);
  const [filterOptions, setFilterOptions] = useState<FilterOptions>(EMPTY_OPTIONS);

  // Filtreler URL'de (FilterBar). Dashboard'daki "Aksiyon Gerekli" bağlantıları ?q=<firma> ile açar.
  const filterConfig = useMemo<PageFilterConfig>(() => ({
    keys: ownerOptions.length ? ['department', 'owner', 'phase', 'status', 'q'] : ['department', 'phase', 'status', 'q'],
    labels: { status: 'Künye', q: 'Müşteri ara' },
    options: { owner: ownerOptions, phase: PHASE_BUCKET_OPTIONS, status: KUNYE_OPTIONS },
  }), [ownerOptions]);
  const { values: filters, set: setFilters } = useUrlFilters(filterConfig, { allowedDepartments });
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const extraFilter = (key: ExtraFilterKey) => searchParams?.get(key)?.trim() ?? '';
  const setExtraFilter = (key: ExtraFilterKey, value: string) => {
    const next = new URLSearchParams(searchParams?.toString() ?? '');
    if (value) next.set(key, value); else next.delete(key);
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };
  const debouncedQ = filters.q ?? '';
  const selectedOwner = resolveOwner(filters.owner, ownerOptions);
  const ownerFilter = filters.owner ?? '';
  const departmentFilter = filters.department ?? '';
  const sectorFilter = extraFilter('sector');
  const integrationFilter = extraFilter('integration');
  const kasaFilter = extraFilter('kasa');
  const posFilter = extraFilter('pos');
  const kunyeFilter = filters.status ?? '';
  const fazFilter = filters.phase ?? '';

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState<StatsPayload>(EMPTY_STATS);
  const [showAdvanced, setShowAdvanced] = useState(() => EXTRA_FILTER_KEYS.some((key) => Boolean(searchParams?.get(key))));

  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<ModalMode>('create');
  const [busySave, setBusySave] = useState(false);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [musteri, setMusteri] = useState('');
  const [sektor, setSektor] = useState('');
  const [sorumlu, setSorumlu] = useState('');
  const [ownerUserId, setOwnerUserId] = useState('');
  const [entegrasyonTipi, setEntegrasyonTipi] = useState('');
  const [customerType, setCustomerType] = useState('standard');
  const [hasCustomerRole, setHasCustomerRole] = useState(true);
  const [hasBusinessPartnerRole, setHasBusinessPartnerRole] = useState(false);
  const [partnerSubtype, setPartnerSubtype] = useState('Entegrasyon Firması');
  const [integrationEnabled, setIntegrationEnabled] = useState(false);
  const [relationshipsLoading, setRelationshipsLoading] = useState(false);
  const [isKolu, setIsKolu] = useState('Retail');
  const [newPosTeblig, setNewPosTeblig] = useState('');
  // Hunter / Farmer: yeni müşteri her zaman Hunter olarak açılır (Çağdaş Bey, 07.09);
  // Farmer'a geçiş künyeden yapılır.
  const [pipelinePolicy, setPipelinePolicy] = useState('phase_required');

  const displayMeName = useMemo(() => (me?.full_name ?? '').trim(), [me?.full_name]);
  const canAssignCustomers = Boolean(me?.permissions?.includes('customer.assign'));
  const canManageClassification = Boolean(me?.permissions?.includes('customer.classification.manage'));
  const canCreateCustomers = Boolean(me?.permissions?.includes('customer.create'));
  const canUpdateAnyCustomer = Boolean(me?.permissions?.includes('customer.update.any'));
  const canUpdateOwnCustomer = Boolean(me?.permissions?.includes('customer.update.own'));
  const ownerDirectoryOptions = canAssignCustomers ? allowed : allowed.filter((user) => user.id === me?.id);

  const canEditCustomer = (row: CrmRow) => canUpdateAnyCustomer
    || (canUpdateOwnCustomer && Boolean(me?.id) && row.owner_user_id === me?.id);

  useEffect(() => {
    setPage(1);
  }, [debouncedQ, ownerFilter, departmentFilter, sectorFilter, integrationFilter, kasaFilter, posFilter, kunyeFilter, fazFilter, pageSize]);

  /** list + stats aynı filtre parametreleri (sayılar tutarlı). */
  function buildFilterParams(params: URLSearchParams) {
    if (debouncedQ) params.set('q', debouncedQ);
    if (selectedOwner?.id) params.set('owner_id', selectedOwner.id);
    if (selectedOwner) params.set('owner', selectedOwner.name);
    if (departmentFilter) params.set('department', departmentFilter);
    if (sectorFilter) params.set('sector', sectorFilter);
    if (integrationFilter) params.set('integration', integrationFilter);
    if (kasaFilter) params.set('kasa_firmasi', kasaFilter);
    if (posFilter) params.set('pos_teblig', posFilter);
    if (kunyeFilter) params.set('kunye_status', kunyeFilter);
    if (fazFilter) params.set('faz_no', fazFilter);
    return params;
  }

  async function loadBaseData() {
    const [meRes, usersRes, optionsRes] = await Promise.all([
      fetch('/api/me', { cache: 'no-store' }),
      fetch('/api/allowed-users-lite', { cache: 'no-store' }),
      fetch('/api/crm/options', { cache: 'no-store' }),
    ]);

    if (!meRes.ok) {
      location.href = '/login';
      return;
    }

    const meJson = await meRes.json().catch(() => ({}));
    setMe(meJson.me ?? null);

    if (usersRes.ok) {
      const usersJson = await usersRes.json().catch(() => ({}));
      setAllowed((usersJson.users ?? []).filter((x: AllowedUser) => (x.full_name ?? '').trim().length > 0));
    }

    if (optionsRes.ok) {
      const optionsJson = await optionsRes.json().catch(() => ({}));
      setFilterOptions({ ...EMPTY_OPTIONS, ...(optionsJson ?? {}) });
      setPageSize(normalizePageSize(optionsJson.defaultPageSize));
    }
  }

  async function loadStats() {
    const params = buildFilterParams(new URLSearchParams());
    const statsRes = await fetch(`/api/crm/stats?${params.toString()}`, { cache: 'no-store' });
    if (statsRes.ok) {
      const statsJson = await statsRes.json().catch(() => ({}));
      setStats({ ...EMPTY_STATS, ...(statsJson ?? {}) });
    }
  }

  async function loadRows(nextPage = page) {
    setMsg(null);
    setLoading(true);
    try {
      const params = buildFilterParams(new URLSearchParams({ page: String(nextPage), pageSize: String(pageSize) }));
      params.set('include_report_only', '1');

      const listRes = await fetch(`/api/crm/list?${params.toString()}`, { cache: 'no-store' });
      const listJson = await listRes.json().catch(() => ({}));
      if (!listRes.ok) {
        setMsg(listJson?.message || 'Bu ekrana erişim yetkin yok.');
        setRows([]);
        setTotal(0);
      } else {
        setRows(listJson.rows ?? []);
        setTotal(Number(listJson.total ?? 0));
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadBaseData();
  }, []);

  useEffect(() => {
    void Promise.all([loadStats(), loadRows(page)]);
  }, [page, debouncedQ, ownerFilter, departmentFilter, sectorFilter, integrationFilter, kasaFilter, posFilter, kunyeFilter, fazFilter, pageSize]);

  const sectorOptions = useMemo(
    () =>
      uniqueOptions([
        ...filterOptions.sectorCatalogOptions.map((item) => item.value),
        ...filterOptions.sectorOptions,
        ...rows.map((r) => r.sektor),
        ...stats.bySector.map((r) => r.label),
      ]),
    [filterOptions.sectorCatalogOptions, filterOptions.sectorOptions, rows, stats.bySector]
  );

  const integrationOptions = useMemo(
    () => uniqueOptions([...filterOptions.integrationCatalogOptions.map((item) => item.value), ...filterOptions.integrationOptions, ...rows.map((r) => r.entegrasyon_tipi)]),
    [filterOptions.integrationCatalogOptions, filterOptions.integrationOptions, rows]
  );
  const sectorFormOptions = useMemo(
    () => uniqueOptions([...filterOptions.sectorCatalogOptions.map((item) => item.value), sektor]),
    [filterOptions.sectorCatalogOptions, sektor],
  );
  const integrationFormOptions = useMemo(
    () => uniqueOptions([...filterOptions.integrationCatalogOptions.map((item) => item.value), entegrasyonTipi]),
    [filterOptions.integrationCatalogOptions, entegrasyonTipi],
  );

  const kasaOptions = useMemo(
    () => uniqueOptions([...filterOptions.kasaOptions, ...rows.map((r) => r.kasa_firmasi)]),
    [filterOptions.kasaOptions, rows]
  );

  const visibleRows = rows;

  const visibleTotal = visibleRows.length;

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const currentPage = Math.min(page, totalPages);
  const phaseBuckets = useMemo(() => buildPhaseBuckets(stats.byPhase), [stats.byPhase]);
  const maxPhaseBucket = Math.max(1, ...phaseBuckets.map((item) => item.value));
  const accountCount = stats.byOwner.filter((item) => item.label !== HAVUZ_ACCOUNT_NAME).length;
  const sektorEksik = stats.bySector.filter((item) => !item.label.trim() || item.label.trim() === '-').reduce((sum, item) => sum + item.value, 0);

  const resetForm = () => {
    setEditingId(null);
    setMusteri('');
    setSektor('');
    setSorumlu(displayMeName || HAVUZ_ACCOUNT_NAME);
    setOwnerUserId(me?.id ?? '');
    setEntegrasyonTipi('');
    setCustomerType('standard');
    setHasCustomerRole(true);
    setHasBusinessPartnerRole(false);
    setPartnerSubtype('Entegrasyon Firması');
    setIntegrationEnabled(false);
    setIsKolu('Retail');
    setNewPosTeblig('');
    setPipelinePolicy('phase_required');
  };

  const openCreate = () => {
    if (!canCreateCustomers) return;
    setMode('create');
    resetForm();
    setOpen(true);
  };

  const openEdit = (row: CrmRow) => {
    if (!canEditCustomer(row)) return;
    setMode('edit');
    setEditingId(row.musteri_id);
    setMusteri(row.musteri ?? '');
    setSektor(row.sektor ?? '');
    setSorumlu(row.sorumlu ?? displayMeName ?? HAVUZ_ACCOUNT_NAME);
    setOwnerUserId(row.owner_user_id ?? '');
    setEntegrasyonTipi(row.entegrasyon_tipi ?? '');
    setCustomerType(row.customer_type ?? 'standard');
    setHasCustomerRole(row.customer_type !== 'business_partner');
    setHasBusinessPartnerRole(row.customer_type === 'business_partner');
    setPartnerSubtype('Entegrasyon Firması');
    setIntegrationEnabled(false);
    setIsKolu(row.is_kolu ?? 'Retail');
    setPipelinePolicy(row.pipeline_policy ?? 'phase_required');
    setMsg(null);
    setOpen(true);
    if (canManageClassification) {
      setRelationshipsLoading(true);
      void fetch(`/api/crm/relationships?customer_id=${encodeURIComponent(row.musteri_id)}`, { cache: 'no-store' })
        .then(async (res) => {
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(data?.message || 'Firma ilişkileri yüklenemedi.');
          const relations = (data.rows ?? []) as OrganizationRelation[];
          const customerRelation = relations.find((item) => item.role_key === 'customer');
          const partnerRelation = relations.find((item) => item.role_key === 'business_partner');
          setHasCustomerRole(Boolean(customerRelation?.is_active));
          setHasBusinessPartnerRole(Boolean(partnerRelation?.is_active));
          setPartnerSubtype(partnerRelation?.subtype || 'Entegrasyon Firması');
          setIntegrationEnabled(Boolean(data.integration_enabled));
        })
        .catch((error) => setMsg(error instanceof Error ? error.message : 'Firma ilişkileri yüklenemedi.'))
        .finally(() => setRelationshipsLoading(false));
    }
  };

  async function saveCustomer() {
    setMsg(null);
    if (!musteri.trim()) return setMsg('Müşteri adı zorunlu.');
    if (musteri.trim().length > CUSTOMER_NAME_MAX) return setMsg(`Müşteri adı en fazla ${CUSTOMER_NAME_MAX} karakter olabilir.`);
    if (!/[\p{L}\p{N}]/u.test(musteri)) return setMsg('Müşteri adı harf veya rakam içermelidir.');
    if (!sorumlu.trim()) return setMsg('Sorumlu seçmek zorunlu.');
    if (mode === 'create' && !newPosTeblig && !/bank/i.test(isKolu)) return setMsg('EFT-POS / 507 seçimi zorunlu.');
    if (canManageClassification && !hasCustomerRole && !hasBusinessPartnerRole) {
      return setMsg('Firma en az bir role sahip olmalıdır: Müşteri veya İş Ortağı.');
    }
    setBusySave(true);
    try {
      const url = mode === 'create' ? '/api/crm/create' : '/api/crm/update';
      const body: Record<string, unknown> = {
        musteri: musteri.trim(),
        sektor: sektor.trim() || null,
        sorumlu: sorumlu.trim(),
        owner_user_id: ownerUserId || null,
        entegrasyon_tipi: entegrasyonTipi.trim() || null,
        // satis_olasiligi bilerek gönderilmiyor (08.09 kararı: "bu oranı veremeyiz");
        // update API'si alan gelmeyince mevcut değeri korur.
        customer_type: canManageClassification && hasBusinessPartnerRole && !hasCustomerRole
          ? 'business_partner'
          : customerType,
        pipeline_policy: pipelinePolicy,
        is_kolu: isKolu,
      };
      // Yeni müşteri her zaman Hunter açılır; etiket sadece künyeden değişir (08.09 kararı).
      if (mode === 'create') body.satici_etiketi = 'Hunter';
      if (mode === 'create' && newPosTeblig) body.pos_teblig = newPosTeblig;
      if (mode === 'edit') body.musteriId = editingId;

      const post = () => fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      let res = await post();
      let j = await res.json().catch(() => ({}));
      // Benzer adlı firma varsa (yazım hatası olası mükerrer) önce kullanıcıya sor.
      if (res.status === 409 && j?.code === 'similar_customer') {
        const list = Array.isArray(j.similar) ? j.similar.join('\n• ') : '';
        if (!window.confirm(`Benzer isimli firma zaten var:\n• ${list}\n\nAynı firma olabilir. Yine de yeni firma açılsın mı?`)) {
          setMsg('Kayıt iptal edildi: benzer firma mevcut.');
          return;
        }
        body.confirm_similar = true;
        res = await post();
        j = await res.json().catch(() => ({}));
      }
      if (!res.ok) {
        const errorMessage = j?.message || (mode === 'create' ? 'Müşteri eklenemedi.' : 'Müşteri güncellenemedi.');
        setMsg(errorMessage);
        appToast.error('Müşteri kaydedilemedi', errorMessage);
        return;
      }

      const customerId = mode === 'create' ? String(j?.id ?? '') : String(editingId ?? '');
      if (canManageClassification && customerId) {
        const relationshipRes = await fetch('/api/crm/relationships', {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            customer_id: customerId,
            customer: hasCustomerRole,
            business_partner: hasBusinessPartnerRole,
            partner_subtype: hasBusinessPartnerRole ? partnerSubtype : null,
            integration_enabled: integrationEnabled,
          }),
        });
        const relationshipJson = await relationshipRes.json().catch(() => ({}));
        if (!relationshipRes.ok) {
          if (mode === 'create') {
            setMode('edit');
            setEditingId(customerId);
          }
          throw new Error(relationshipJson?.message || 'Firma bilgileri kaydedildi ancak firma rolleri kaydedilemedi.');
        }
      }

      setOpen(false);
      resetForm();
      await Promise.all([loadRows(1), loadStats()]);
      setPage(1);
      const successMessage = mode === 'create' ? `Müşteri eklendi: ${musteri.trim().toLocaleUpperCase('tr-TR')}.` : (j?.message ?? 'Müşteri bilgileri kaydedildi.');
      setMsg(successMessage);
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Müşteri kaydedilemedi. Bağlantınızı kontrol edip tekrar deneyin.';
      setMsg(errorMessage);
      appToast.error('Müşteri kaydedilemedi', errorMessage);
    } finally {
      setBusySave(false);
    }
  }

  function applyPhaseBucket(filterValue: string) {
    setFilters({ phase: fazFilter === filterValue ? undefined : filterValue });
  }

  return (
    <main className="customers-page">
      <style jsx>{`
        .customers-page { display: grid; gap: 18px; }
        .pax-hero {
          position: relative;
          overflow: hidden;
          display: grid;
          grid-template-columns: 1fr;
          gap: 18px;
          border: 1px solid rgba(255,255,255,0.16);
          border-radius: 30px;
          padding: 24px;
          color: white;
          background:
            radial-gradient(circle at top right, rgba(255,255,255,0.18), transparent 28%),
            radial-gradient(circle at bottom left, rgba(255,255,255,0.08), transparent 24%),
            linear-gradient(135deg, #07111f 0%, #0f2354 42%, #2563eb 100%);
          box-shadow: 0 28px 50px rgba(37,99,235,0.18);
        }
        .hero::after {
          content: '';
          position: absolute;
          inset: auto -90px -110px auto;
          width: 280px;
          height: 280px;
          border-radius: 999px;
          background: rgba(255,255,255,0.08);
        }
        .hero-copy {
          position: relative; z-index: 1; display: flex; justify-content: flex-end; align-items: center;
        }
        .eyebrow {
          display: inline-flex; align-items: center; gap: 8px; width: fit-content; padding: 8px 12px;
          border-radius: 999px; font-size: 12px; font-weight: 800; letter-spacing: .03em;
          background: rgba(255,255,255,0.12); border: 1px solid rgba(255,255,255,0.14);
        }
        .hero-title {
          margin: 0; font-size: clamp(26px, 3vw, 36px); line-height: 1.03;
          letter-spacing: -0.04em; font-weight: 900;
        }
        .hero-sub { margin: 0; max-width: 720px; color: rgba(255,255,255,0.84); font-size: 14px; line-height: 1.65; }
        .hero-tools { display: flex; flex-wrap: wrap; gap: 10px; }
        .hero-metrics { position: relative; z-index: 1; display: grid; gap: 12px; align-content: start; }
        .hero-summary {
          display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px;
        }
        .executive-card {
          padding: 18px; border-radius: 24px; background: rgba(255,255,255,0.12);
          border: 1px solid rgba(255,255,255,0.14); backdrop-filter: blur(12px); display: grid; gap: 14px;
          box-shadow: inset 0 1px 0 rgba(255,255,255,.08);
          min-height: 310px;
          overflow: hidden;
        }
        .executive-card.is-risk { background: linear-gradient(180deg, rgba(255,247,237,.16) 0%, rgba(255,255,255,.10) 100%); border-color: rgba(254,215,170,.48); }
        .executive-head {
          display: flex; align-items: flex-start; justify-content: space-between; gap: 12px;
        }
        .executive-kicker {
          font-size: 11px; color: rgba(255,255,255,.7); text-transform: uppercase; letter-spacing: .08em; font-weight: 900;
        }
        .executive-value { font-size: 38px; line-height: 1; font-weight: 900; letter-spacing: -0.04em; }
        .executive-sub { font-size: 12px; line-height: 1.55; color: rgba(255,255,255,.76); margin-top: 6px; }
        .executive-main {
          display: grid; grid-template-columns: minmax(0, 1fr) 116px; gap: 16px; align-items: center;
          min-width: 0;
        }
        .donut-wrap { display: grid; gap: 10px; justify-items: center; min-width: 0; }
        .donut {
          width: 96px; height: 96px; border-radius: 999px; position: relative;
          box-shadow: inset 0 0 0 1px rgba(255,255,255,.08);
        }
        .donut::after {
          content: ''; position: absolute; inset: 16px; border-radius: 999px; background: rgba(15,23,42,.92);
          box-shadow: inset 0 1px 0 rgba(255,255,255,.06);
        }
        .donut-center {
          position: absolute; inset: 0; z-index: 1; display: grid; place-items: center; text-align: center; padding: 0 10px;
        }
        .donut-center > div { display: grid; justify-items: center; gap: 4px; max-width: 62px; width: 100%; }
        .donut-center strong { font-size: 17px; line-height: 1; font-weight: 900; white-space: nowrap; max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
        .donut-center span { font-size: 9px; line-height: 1.05; color: rgba(255,255,255,.74); text-transform: uppercase; letter-spacing: .04em; text-align: center; word-break: keep-all; max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
        .split-stats { display: grid; gap: 8px; min-width: 0; }
        .split-row {
          display: grid; grid-template-columns: 10px minmax(56px, 1fr) minmax(24px, auto); gap: 10px; align-items: center;
          font-size: 12px; color: rgba(255,255,255,.84);
          min-width: 0;
        }
        .split-row span:not(.split-dot) { min-width: 0; }
        .split-row strong { justify-self: end; white-space: nowrap; }
        .split-dot { width: 8px; height: 8px; border-radius: 999px; }
        .split-bar { height: 6px; border-radius: 999px; background: rgba(255,255,255,.12); overflow: hidden; }
        .split-bar span { display:block; height:100%; border-radius:inherit; background: rgba(255,255,255,.82); }
        .donut-secondary {
          display: grid; grid-template-columns: 116px minmax(0, 1fr); gap: 14px; align-items: center;
          min-height: 88px; padding: 12px; border-radius: 18px; background: rgba(255,255,255,.08); border: 1px solid rgba(255,255,255,.10);
        }
        .donut-secondary-info { display: grid; gap: 8px; min-width: 0; }
        .donut-secondary-kicker { font-size: 11px; color: rgba(255,255,255,.72); text-transform: uppercase; letter-spacing: .06em; font-weight: 800; }
        .donut-secondary-title { font-size: 18px; line-height: 1.1; font-weight: 900; }
        .donut-secondary-note { font-size: 12px; line-height: 1.45; color: rgba(255,255,255,.76); }
        .legend-list { display: grid; gap: 6px; }
        .legend-row { display: grid; grid-template-columns: 10px minmax(0, 1fr) auto; gap: 8px; align-items: center; font-size: 12px; color: rgba(255,255,255,.86); }
        .legend-row strong { white-space: nowrap; }
        .sector-bars, .owner-bars { display: grid; gap: 10px; }
        .bar-row {
          display: grid; grid-template-columns: minmax(104px, 132px) minmax(0, 1fr) auto; gap: 10px; align-items: center;
          font-size: 12px; color: rgba(255,255,255,.9);
        }
        .bar-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 700; }
        .bar-track { height: 8px; border-radius: 999px; background: rgba(255,255,255,.12); overflow: hidden; }
        .bar-track span { display:block; height:100%; border-radius:inherit; background: linear-gradient(90deg, rgba(191,219,254,.95), rgba(255,255,255,.75)); }
        .bar-value { font-size: 12px; font-weight: 900; color: #fff; }
        .owner-layout { display: grid; grid-template-columns: minmax(0, 1fr) 132px; gap: 16px; align-items: center; }
        .hero-metric {
          padding: 18px; border-radius: 24px; background: rgba(255,255,255,0.12);
          border: 1px solid rgba(255,255,255,0.14); backdrop-filter: blur(12px); display: grid; gap: 12px;
          box-shadow: inset 0 1px 0 rgba(255,255,255,.08);
        }
        .hero-metric.is-risk {
          background: linear-gradient(180deg, rgba(255,247,237,.18) 0%, rgba(255,255,255,.10) 100%);
          border-color: rgba(254,215,170,.48);
        }
        .hero-metric-label {
          font-size: 12px; color: rgba(255,255,255,0.72);
          display: flex; align-items: center; justify-content: space-between; gap: 8px;
          text-transform: uppercase; letter-spacing: .05em; font-weight: 800;
        }
        .hero-metric-value { font-size: 34px; line-height: 1; font-weight: 900; letter-spacing: -0.04em; }
        .hero-metric-note { font-size: 12px; color: rgba(255,255,255,0.76); line-height: 1.55; }
        .hero-progress { height: 8px; border-radius: 999px; background: rgba(255,255,255,.16); overflow: hidden; }
        .hero-progress span { display: block; height: 100%; border-radius: inherit; background: linear-gradient(90deg, rgba(255,255,255,.95), rgba(191,219,254,.72)); }
        .hero-detail-list { display: grid; gap: 8px; }
        .hero-detail-row {
          display: flex; align-items: center; justify-content: space-between; gap: 12px;
          font-size: 12px; color: rgba(255,255,255,.84); padding-top: 8px; border-top: 1px solid rgba(255,255,255,.10);
        }
        .hero-detail-row strong { font-size: 13px; color: white; }
        .hero-inline-meta { display: flex; flex-wrap: wrap; gap: 8px; }
        .hero-meta-pill {
          display: inline-flex; align-items: center; gap: 6px; min-height: 30px; padding: 0 10px;
          border-radius: 999px; background: rgba(255,255,255,.10); border: 1px solid rgba(255,255,255,.12);
          font-size: 12px; color: rgba(255,255,255,.88); font-weight: 800;
        }
        .hero-focus {
          padding: 18px; border-radius: 24px; background: rgba(255,255,255,0.1);
          border: 1px solid rgba(255,255,255,0.14); display: grid; gap: 10px;
        }
        .hero-focus-kicker { font-size: 11px; font-weight: 900; letter-spacing: .06em; text-transform: uppercase; color: rgba(255,255,255,0.72); }
        .hero-focus-title { font-size: 22px; line-height: 1.05; font-weight: 900; letter-spacing: -0.03em; }
        .hero-focus-sub { font-size: 13px; color: rgba(255,255,255,0.76); line-height: 1.55; }
        .hero-focus-bar { height: 10px; border-radius: 999px; background: rgba(255,255,255,0.16); overflow: hidden; }
        .hero-focus-bar span {
          display: block; height: 100%; border-radius: inherit;
          background: linear-gradient(90deg, rgba(255,255,255,0.94), rgba(191,219,254,0.72));
        }

        /* TEMA KURALI: renkler globals.css token'larından gelir, token'lar da
           yalnızca <html data-theme> ile değişir. Bu ekran koyu temada gerçekten
           koyu görünür — "beyaz kartı zorla ayakta tutmak" satır/yazı renklerinin
           birbirinden kopmasına yol açıyordu (koyu satır + koyu yazı hatası).
           Vurgu renkleri iki temada ayrı tanımlanır: */
        .customers-page {
          --cc-accent: #2563eb;
          --cc-primary-a: #0f172a;
          --cc-primary-b: #1e293b;
        }
        :global([data-theme="dark"]) .customers-page {
          --cc-accent: #93b4fd;
          --cc-primary-a: #0e6fc7;
          --cc-primary-b: #6366f1;
        }
        .surface {
          border: 1px solid var(--border); background: var(--surface); color: var(--text);
          border-radius: 24px; padding: 18px; box-shadow: var(--shadow-sm);
        }
        .surface-tight { padding: 14px; }
        .section-head {
          display: flex; align-items: flex-start; justify-content: space-between;
          gap: 12px; margin-bottom: 12px; align-items: center;
        }
        .section-kicker {
          font-size: 12px; font-weight: 900; letter-spacing: .03em; text-transform: uppercase;
          color: var(--cc-accent); margin-bottom: 6px;
        }
        .section-title { display: flex; align-items: center; gap: 8px; font-size: 18px; font-weight: 800; letter-spacing: -0.02em; }
        .count-badge { padding: 2px 9px; border-radius: 999px; background: color-mix(in srgb, #4f46e5 12%, transparent); color: #4f46e5; font-size: 12px; font-weight: 800; font-variant-numeric: tabular-nums; }
        .ghost.row-btn { min-height: 32px; padding: 0 12px; border-radius: 10px; font-size: 12.5px; }
        .section-note { margin-top: 4px; color: var(--text-3); font-size: 13px; line-height: 1.5; }

        .primary, .secondary, .ghost, .phase-segment, .action-card {
          display: inline-flex; align-items: center; justify-content: center; gap: 8px;
          min-height: 42px; border-radius: 14px; padding: 0 14px; font-weight: 800;
          cursor: pointer; transition: .18s ease; text-decoration: none;
        }
        .primary { border: 1px solid var(--cc-primary-a); background: linear-gradient(135deg,var(--cc-primary-a) 0%,var(--cc-primary-b) 100%); color: #fff; }
        .secondary { border: 1px solid rgba(255,255,255,0.18); background: rgba(255,255,255,0.12); color: #fff; }
        .ghost { border: 1px solid var(--border); background: var(--surface-2); color: var(--text); }

        .command-grid { display: grid; grid-template-columns: minmax(0, 1.5fr) minmax(290px, 0.95fr); gap: 18px; }
        .action-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
        .action-card {
          align-items: flex-start; justify-content: flex-start; flex-direction: column;
          min-height: 132px; padding: 16px; border: 1px solid var(--border); background: var(--surface);
          color: var(--text);
        }
        .action-card:hover { transform: translateY(-1px); box-shadow: 0 14px 26px rgba(15,23,42,0.06); }
        .action-card.active { border-color: var(--cc-accent); background: color-mix(in srgb, var(--accent) 10%, var(--surface)); }
        .action-card-top { width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 14px; }
        .action-icon {
          width: 40px; height: 40px; border-radius: 14px; display: inline-flex; align-items: center; justify-content: center;
          background: var(--chip-indigo-bg); color: var(--chip-indigo-color); border: 1px solid var(--chip-indigo-bd);
        }
        .action-value { font-size: 28px; line-height: 1; font-weight: 900; color: var(--text); letter-spacing: -0.03em; }
        .action-title { font-size: 15px; font-weight: 900; color: var(--text); }
        .action-desc { margin-top: 6px; font-size: 12px; line-height: 1.5; color: var(--text-3); }

        .search-shell { display: grid; grid-template-columns: minmax(0, 1.45fr) repeat(3, minmax(180px, 1fr)); gap: 12px; }
        /* align-content: start — komşu alanda açıklama satırı olsa bile select uzamaz. */
        .field { display: grid; gap: 8px; align-content: start; }
        .field-label { font-size: 12px; font-weight: 900; color: var(--text-2); }
        .input, .select {
          width: 100%; min-height: 46px; border-radius: 14px; border: 1px solid var(--border);
          padding: 0 14px; background: var(--surface); color: var(--text); outline: none;
        }
        .search-input {
          display: flex; align-items: center; gap: 10px; min-height: 46px; padding: 0 14px;
          border-radius: 14px; border: 1px solid var(--border); background: var(--surface);
        }
        .search-input input { flex: 1; min-width: 0; border: none; outline: none; padding: 0; background: transparent; }

        .phase-strip { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 12px; }
        .phase-segment {
          flex-direction: column;
          align-items: flex-start;
          justify-content: flex-start;
          min-height: 0;
          gap: 8px;
          padding: 10px 14px;
          border: 1px solid var(--border);
          background: var(--surface);
          text-align: left;
        }
        .phase-segment.active { outline: 2px solid var(--accent-soft); border-color: var(--accent-border); }
        .phase-segment-head {
          width: 100%;
          display: flex; align-items: center; justify-content: space-between; gap: 10px;
          text-align: left;
        }
        .phase-segment-head > div:first-child { min-width: 0; text-align: left; }        .phase-segment-head {
          width: 100%;
          display: block;
          margin-bottom: 14px;
          text-align: left;
        }
        .phase-segment-head > div { width: 100%; min-width: 0; text-align: left; }
        .phase-segment-name {
          display: block;
          min-height: 20px;
          margin: 0;
          padding: 0;
          font-size: 14px;
          font-weight: 800;
          line-height: 20px;
          /* Kart zemini her temada açık pastel (inline gradient) → yazı sabit koyu;
             var(--text) koyu temada beyaza dönüp kartı okunmaz yapıyordu (08.09). */
          color: #0f172a;
          text-align: left;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .phase-segment-range {
          display: block;
          margin: 2px 0 0;
          padding: 0;
          font-size: 12px;
          line-height: 16px;
          color: #475569;
          text-align: left;
        }
        .phase-segment-value { font-size: 22px; font-weight: 800; font-variant-numeric: tabular-nums; letter-spacing: -0.03em; color: #0f172a; line-height: 1; }
        .phase-progress { width: 100%; height: 5px; border-radius: 999px; background: rgba(15, 23, 42, 0.14); overflow: hidden; }
        .phase-progress span {
          display: block; height: 100%; border-radius: inherit;
          background: linear-gradient(90deg, #4338ca, #6366f1);
        }
        .phase-segment.active { outline: 2px solid #4338ca; border-color: #4338ca; }

        .customer-filter-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
        .customer-filter-actions .row-btn { min-height: 36px; }
        .customer-filter-tokens { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 8px; }
        .result-bar {
          display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
          padding: 14px 16px; border-radius: 18px; background: var(--surface-2);
          border: 1px solid var(--border);
        }
        .result-copy { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
        .result-metric { display: grid; gap: 2px; }
        .result-metric strong { font-size: 26px; line-height: 1; letter-spacing: -0.03em; }
        .result-metric span { font-size: 12px; color: var(--text-3); }
        .token-row { display: flex; flex-wrap: wrap; gap: 8px; }
        .token {
          display: inline-flex; align-items: center; gap: 10px; min-height: 34px; padding: 0 12px;
          border-radius: 999px; background: var(--chip-indigo-bg); border: 1px solid var(--chip-indigo-bd); color: var(--chip-indigo-color);
          font-size: 12px; font-weight: 800;
        }
        .token button { border: none; background: transparent; color: inherit; cursor: pointer; font-weight: 900; }

        .insight-column { display: grid; gap: 14px; }
        .insight-banner {
          display: grid; gap: 14px; padding: 16px; border-radius: 22px;
          background: linear-gradient(180deg, #0f172a 0%, #1e293b 100%); color: white;
          border: 1px solid rgba(15,23,42,0.08);
        }
        .insight-banner-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
        .insight-banner strong { font-size: 24px; line-height: 1; letter-spacing: -0.03em; }
        .insight-note { color: rgba(255,255,255,0.74); font-size: 12px; line-height: 1.55; }
        .list-card { display: grid; gap: 12px; }
        .mini-list, .sector-grid { display: grid; gap: 10px; }
        .mini-item, .sector-item {
          display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 10px; align-items: center;
          padding: 12px 14px; border-radius: 16px; background: var(--surface-2); border: 1px solid var(--border);
        }
        .mini-label, .sector-label { font-size: 13px; font-weight: 700; color: var(--text); }
        .mini-value {
          min-width: 36px; height: 30px; display: inline-flex; align-items: center; justify-content: center;
          padding: 0 10px; border-radius: 999px; background: var(--surface); border: 1px solid var(--border);
          font-size: 12px; font-weight: 900; color: var(--text);
        }
        .sector-value { font-size: 12px; font-weight: 900; color: var(--cc-accent); }

        .table-wrap { overflow: auto; border: 1px solid var(--border); border-radius: 12px; }
        /* Tablo kaba sığar: sabit 980px taban genişliği kaldırıldı, uzun hücreler satır kırar
           (yakınlaştırılmış tarayıcıda 'İşlem' kolonu kesiliyordu). overflow:auto yalnız yedek. */
        table { width: 100%; min-width: 0; border-collapse: collapse; background: var(--surface); table-layout: auto; }
        th {
          text-align: left; padding: 9px 12px; font-size: 11px; font-weight: 700; letter-spacing: .04em;
          text-transform: uppercase; color: var(--text-3); background: var(--surface-2); border-bottom: 1px solid var(--border);
        }
        td { padding: 9px 12px; border-bottom: 1px solid var(--border); font-size: 13px; vertical-align: middle; color: var(--text-2); }
        td.ct-cell { max-width: 180px; white-space: normal; overflow-wrap: anywhere; color: var(--text-2); font-weight: 600; line-height: 1.3; }
        tbody tr:nth-child(even) { background: color-mix(in srgb, var(--text) 4%, transparent); }
        .name { color: var(--text); font-weight: 900; text-decoration: none; }
        .name-row { display: flex; align-items: center; gap: 6px 10px; flex-wrap: wrap; }
        .pill.seg-pill { min-height: 22px; padding: 0 9px; font-size: 11px; font-weight: 800; }
        .pill.phase-pill { min-height: 26px; padding: 0 10px; white-space: nowrap; }
        .muted { color: var(--text-3); font-size: 12px; margin-top: 6px; }
        .pill {
          display: inline-flex; align-items: center; justify-content: center; min-height: 30px;
          padding: 0 12px; border-radius: 999px; font-size: 12px; font-weight: 900; white-space: nowrap;
        }
        .phase-column { width: 210px; }
        .kunye-column { width: 110px; text-align: center; }
        .kunye-pill { min-width: 76px; min-height: 26px; justify-content: center; }
        .actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
        .link-btn {
          display: inline-flex; align-items: center; justify-content: center; min-height: 34px; padding: 0 12px;
          border-radius: 12px; border: 1px solid var(--border); background: var(--surface); color: var(--text);
          font-size: 12px; font-weight: 900; text-decoration: none; cursor: pointer;
        }
        .pager {
          display: flex; align-items: center; justify-content: space-between; gap: 12px;
          flex-wrap: wrap; margin-top: 14px;
        }
        .pager-buttons { display: flex; gap: 8px; flex-wrap: wrap; }
        .message {
          font-size: 13px; color: var(--chip-red-color); background: var(--chip-red-bg);
          padding: 12px 14px; border-radius: 14px; border: 1px solid var(--chip-red-bd);
        }

        .modal {
          position: fixed; inset: 0; background: rgba(15,23,42,.42); display: grid;
          place-items: center; padding: 20px; z-index: 100; backdrop-filter: blur(4px);
        }
        .modal-box {
          width: min(720px, 100%); display: grid; gap: 18px; border-radius: 24px; padding: 22px;
          background: var(--surface); color: var(--text); border: 1px solid var(--border); box-shadow: 0 32px 60px rgba(15,23,42,.28);
        }
        .title { font-size: 24px; line-height: 1.1; font-weight: 900; letter-spacing: -0.03em; color: var(--text); }
        /* 08.09: --text-3 modal zemininde 4,2:1 kalıyordu (küçük punto için 4,5 gerekir). */
        .sub { margin-top: 8px; color: var(--text-2); font-size: 13px; line-height: 1.55; }
        .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
        .label { font-size: 12px; font-weight: 900; color: var(--text-2); }
        .tooltip-anchor { position: relative; }
        .tooltip-anchor::after {
          content: attr(data-tip);
          position: absolute;
          left: 50%;
          bottom: calc(100% + 10px);
          transform: translateX(-50%) translateY(4px);
          width: max-content;
          max-width: min(260px, calc(100vw - 48px));
          padding: 10px 12px;
          border-radius: 12px;
          background: rgba(15,23,42,0.96);
          color: #fff;
          font-size: 12px;
          font-weight: 700;
          line-height: 1.45;
          box-shadow: 0 18px 40px rgba(15,23,42,.28);
          opacity: 0;
          pointer-events: none;
          transition: .18s ease;
          z-index: 40;
          white-space: normal;
          text-align: left;
        }
        .tooltip-anchor::before {
          content: '';
          position: absolute;
          left: 50%;
          bottom: calc(100% + 4px);
          transform: translateX(-50%) translateY(4px);
          border: 6px solid transparent;
          border-top-color: rgba(15,23,42,0.96);
          opacity: 0;
          pointer-events: none;
          transition: .18s ease;
          z-index: 39;
        }
        .tooltip-anchor:hover::after,
        .tooltip-anchor:hover::before {
          opacity: 1;
          transform: translateX(-50%) translateY(0);
        }

        @media (max-width: 1200px) {
          .pax-hero, .command-grid, .search-shell { grid-template-columns: 1fr; }
          .action-grid, .advanced-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
        }
        @media (max-width: 900px) {
          .phase-strip, .grid, .hero-summary, .action-grid, .advanced-grid { grid-template-columns: 1fr; }
          .donut-secondary, .owner-layout, .executive-main { grid-template-columns: 1fr; }
        }
        @media (max-width: 720px) {
          .pax-hero, .surface, .modal-box { padding: 16px; border-radius: 20px; }
        }
      `}</style>

      <CustomersHero total={stats.total} kunyeTamam={stats.kunyeVar} kunyeEksik={stats.kunyeEksik} sektorEksik={sektorEksik} accountCount={accountCount} />

            <section className="surface">
        <FilterBar config={filterConfig} allowedDepartments={allowedDepartments} showScope={false} prominentSearch
          actions={<button type="button" className="ghost row-btn" aria-expanded={showAdvanced} onClick={() => setShowAdvanced((prev) => !prev)}>
            <Filter size={15} /> Firma özellikleri{[sectorFilter, integrationFilter, kasaFilter, posFilter].filter(Boolean).length ? ` (${[sectorFilter, integrationFilter, kasaFilter, posFilter].filter(Boolean).length})` : ''}
            <ChevronDown size={15} style={{ transform: showAdvanced ? 'rotate(180deg)' : undefined }} />
          </button>}
          extraFields={showAdvanced ? <>
            <FilterSelectField label="Sektör" value={sectorFilter} onChange={(value) => setExtraFilter('sector', value)}>
              <option value="">Tüm sektörler</option>{sectorOptions.map((name) => <option key={name} value={name}>{name}</option>)}
            </FilterSelectField>
            <FilterSelectField label="Entegrasyon" value={integrationFilter} onChange={(value) => setExtraFilter('integration', value)}>
              <option value="">Tüm entegrasyonlar</option>{integrationOptions.map((name) => <option key={name} value={name}>{name}</option>)}
            </FilterSelectField>
            <FilterSelectField label="Kasa firması" value={kasaFilter} onChange={(value) => setExtraFilter('kasa', value)}>
              <option value="">Tüm kasa firmaları</option>{kasaOptions.map((name) => <option key={name} value={name}>{name}</option>)}
            </FilterSelectField>
            <FilterSelectField label="EFT-POS / 507" value={posFilter} onChange={(value) => setExtraFilter('pos', value)}>
              <option value="">Tümü</option>{POS_TEBLIG_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}<option value="none">Seçilmedi</option>
            </FilterSelectField>
          </> : undefined} />
        {[sectorFilter, integrationFilter, kasaFilter, posFilter].some(Boolean) ? <div className="customer-filter-tokens">
          {([['sector', 'Sektör', sectorFilter], ['integration', 'Entegrasyon', integrationFilter], ['kasa', 'Kasa', kasaFilter], ['pos', 'EFT-POS / 507', posFilter === 'none' ? 'Seçilmedi' : posTebligLabel(posFilter)]] as const).filter((item) => item[2]).map(([key, label, value]) =>
            <button key={key} type="button" className="token" onClick={() => setExtraFilter(key, '')} aria-label={`${label}: ${value} filtresini kaldır`}>{label}: {value} ×</button>)}
        </div> : null}

        <div style={{ marginTop: 12 }}>
          <div className="phase-strip">
            {phaseBuckets.map((item) => (
              <button
                key={item.key}
                type="button"
                className={`phase-segment ${fazFilter === item.filterValue ? 'active' : ''}`}
                style={{ background: item.tone }}
                title="Listeyi bu aşamadaki müşterilere daralt"
                onClick={() => applyPhaseBucket(item.filterValue)}
              >
                <div className="phase-segment-head">
                  <div>
                    <div className="phase-segment-name">{item.label}</div>
                    <div className="phase-segment-range">{item.range}</div>
                  </div>
                  <div className="phase-segment-value">{item.value}</div>
                </div>
                <div className="phase-progress">
                  <span style={{ width: `${(item.value / maxPhaseBucket) * 100}%` }} />
                </div>
              </button>
            ))}
          </div>
        </div>

      </section>

      {msg ? <div className="message">{msg}</div> : null}

      <section className="surface">
        <div className="section-head">
          <div>
            <div className="section-title">Müşteri listesi <span className="count-badge">{total.toLocaleString('tr-TR')}</span></div>
          </div>
          {canCreateCustomers ? <button className="primary" onClick={openCreate}>
            <Plus size={16} strokeWidth={1.7} /> Müşteri ekle
          </button> : null}
        </div>

        <div className="table-wrap">
          <table className="customers-table">
            <thead>
              <tr>
                <th>Müşteri Adı</th>
                <th className="phase-column">Faz</th>
                <th>Sektör</th>
                <th>Account</th>
                <th>Kasa Firması</th>
                <th>EFT-POS / 507</th>
                <th className="kunye-column">Künye</th>
                <th>Entegrasyon</th>
                <th style={{ width: 96 }}>İşlem</th>
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((r) => (
                <tr key={r.musteri_id}>
                  <td>
                    <div className="name-row">
                      <Link className="name" href={`/crm/${r.musteri_id}`} title="Müşteri detayına git" style={{ fontSize: 14, fontWeight: 800, color: 'var(--accent, #0e6fc7)', textDecoration: 'none' }}>
                        {r.musteri}
                      </Link>
                      {(() => {
                        const segmentation = deriveCustomerSegmentation(r.aktif_faz_no);
                        const firmaTone = customerStatusTone(segmentation.firmaDurumu);
                        const yonetimTone = managementTypeTone(segmentation.yonetimTipi);
                        return (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                            <span className="pill seg-pill" style={{ background: firmaTone.bg, color: firmaTone.color, border: `1px solid ${firmaTone.border}` }}>
                              {segmentation.firmaDurumu}
                            </span>
                            <span className="pill seg-pill" style={{ background: yonetimTone.bg, color: yonetimTone.color, border: `1px solid ${yonetimTone.border}` }}>
                              {segmentation.yonetimTipi}
                            </span>
                          </div>
                        );
                      })()}
                    </div>
                  </td>
                  <td className="phase-column">
                    {(() => {
                      const displayedPhase = getDisplayedPhase(r);
                      if (r.report_only) return <span className="pill" style={{ background: 'var(--chip-gray-bg)', color: 'var(--chip-gray-color)', border: '1px solid var(--chip-gray-bd)' }}>Rapor Müşterisi</span>;
                      if (displayedPhase.phaseNo == null) return null;
                      const phaseMeta = getPhaseMeta(displayedPhase.phaseNo);
                      return (
                        <div style={{ display: 'grid', gap: 6, justifyItems: 'start' }}>
                          <span className="pill phase-pill" style={phaseMeta.style}>
                            {phaseMeta.label} · Faz {displayedPhase.phaseNo}
                          </span>
                        </div>
                      );
                    })()}
                  </td>
                  <td className="ct-cell" title={r.sektor ?? undefined}>{r.sektor ?? '—'}</td>
                  <td className="ct-cell" style={{ whiteSpace: 'nowrap' }} title={r.sorumlu ?? undefined}>{r.sorumlu ?? '—'}</td>
                  <td className="ct-cell" title={r.kasa_firmasi ?? undefined}>{r.kasa_firmasi ?? '—'}</td>
                  <td className="ct-cell">{r.pos_teblig ? <span className="pill">{posTebligLabel(r.pos_teblig)}</span> : <span style={{ color: 'var(--muted)' }}>—</span>}</td>
                  <td className="kunye-column">
                    {r.report_only ? (
                      <span className="pill kunye-pill" style={{ background: 'var(--chip-gray-bg)', color: 'var(--chip-gray-color)', border: '1px solid var(--chip-gray-bd)' }}>
                        Kapsam Dışı
                      </span>
                    ) : (
                      <span className="pill kunye-pill" style={statusTone(r.kunye_durumu)}>
                        {presentKunyeStatus(r.kunye_durumu)}
                      </span>
                    )}
                  </td>
                  <td className="ct-cell">{r.entegrasyon_tipi ?? '—'}</td>
                  <td>
                    {canEditCustomer(r) ? <button type="button" className="ghost row-btn" onClick={() => openEdit(r)}>Düzenle</button> : null}
                  </td>
                </tr>
              ))}
              {!loading && !visibleRows.length ? (
                <tr><td colSpan={9} className="muted" style={{ padding: 18 }}>Kayıt bulunamadı.</td></tr>
              ) : null}
              {loading ? (
                <tr><td colSpan={9} className="muted" style={{ padding: 18 }}>Yükleniyor...</td></tr>
              ) : null}
            </tbody>
          </table>
        </div>

        <div className="pager">
          <div className="section-note">Görünen {visibleTotal} müşteri · Toplam havuz {total} · Sayfa {currentPage} / {totalPages}</div>
          <div className="pager-buttons">
            <label className="field" style={{ display: 'flex', alignItems: 'center', gap: 6 }}><span className="field-label">Satır</span><select className="select" value={String(pageSize)} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} aria-label="Sayfa başına müşteri sayısı">{PAGE_SIZE_OPTIONS.map((size) => <option key={size} value={size}>{size}</option>)}</select></label>
            <button className="ghost" disabled={currentPage <= 1 || loading} onClick={() => setPage((p) => Math.max(1, p - 1))}>Önceki</button>
            <button className="ghost" disabled={currentPage >= totalPages || loading} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>Sonraki</button>
          </div>
        </div>
      </section>

      {open ? (
        <div className="modal" onClick={() => setOpen(false)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            <div>
              <div className="title">{mode === 'create' ? 'Müşteri ekle' : 'Müşteriyi düzenle'}</div>
              <div className="sub">
                Müşteri adı, sektör, sorumlu ve entegrasyon bilgileri bu ekrandan düzenlenir.
                Kaydettiğinde değişiklikler doğrudan müşteri kaydına işlenir.
              </div>
            </div>

            <div className="grid">
              <label className="field" style={{ gridColumn: '1 / -1' }}>
                <span className="label">Müşteri adı *</span>
                <input className="input" value={musteri} onChange={(e) => setMusteri(e.target.value)} maxLength={CUSTOMER_NAME_MAX} required aria-required="true" />
              </label>

              <label className="field">
                <span className="label">Sektör</span>
                <select
                  className="select"
                  value={sektor}
                  onChange={(e) => {
                    const nextSektor = e.target.value;
                    setSektor(nextSektor);
                    // Vertical alt sektörü seçildiyse İş Kolu otomatik Vertical önerilir
                    // (kullanıcı isterse değiştirir). Diğer sektörler İş Kolu'na dokunmaz.
                    if (filterOptions.verticalSectorValues.includes(nextSektor)) setIsKolu('Vertical');
                    // Sektor IS ORTAGI secilirse musteri tipi otomatik Is Ortagi
                    // olur (aktivite ekrani is ortagi fazlarini tipe gore getirir).
                    // Kullanici isterse asagidaki alandan degistirebilir.
                    setCustomerType((current) => resolveCustomerTypeForSector({ sektor: nextSektor, customerType: current }));
                    // Eski İŞ ORTAĞI sektör seçimi iş ortağı rolünü önerir;
                    // müşteri rolünü kaldırmaz, iki rol birlikte kullanılabilir.
                    if (isBusinessPartnerSector(nextSektor)) setHasBusinessPartnerRole(true);
                  }}
                >
                  <option value="">Seçiniz</option>
                  {sectorFormOptions.map((name) => (
                    <option key={name} value={name}>{name}</option>
                  ))}
                </select>
              </label>

              <label className="field">
                <span className="label">İş Kolu</span>
                <select className="select" value={isKolu} onChange={(e) => setIsKolu(e.target.value)}>
                  {(filterOptions.isKoluOptions.length ? filterOptions.isKoluOptions : [{ label: 'Retail', value: 'Retail' }]).map((item) => (
                    <option key={item.value} value={item.value}>{item.label}</option>
                  ))}
                </select>
              </label>

              {mode === 'create' ? (
                <label className="field">
                  <span className="label">EFT-POS / 507{/bank/i.test(isKolu) ? '' : ' *'}</span>
                  <select className="select" value={newPosTeblig} onChange={(e) => setNewPosTeblig(e.target.value)}>
                    <option value="">Seçiniz</option>
                    {POS_TEBLIG_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </label>
              ) : null}

              <label className="field">
                <span className="label">Sorumlusu</span>
                <select
                  className="select"
                  value={ownerUserId || (GROUP_OWNERS.includes(sorumlu.trim()) ? `group:${sorumlu.trim()}` : '')}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    if (nextId.startsWith('group:')) {
                      // Grup sahibi (İş Ortakları / Yemek Kartları): kişi hesabı yok, yalnız ad yazılır.
                      setOwnerUserId('');
                      setSorumlu(nextId.slice('group:'.length));
                      return;
                    }
                    const nextOwner = ownerDirectoryOptions.find((user) => user.id === nextId);
                    setOwnerUserId(nextId);
                    setSorumlu(nextOwner ? String(nextOwner.full_name ?? nextOwner.email) : HAVUZ_ACCOUNT_NAME);
                  }}
                  disabled={!canAssignCustomers}
                >
                  {canAssignCustomers ? <option value="">Havuz / Atanmamış</option> : null}
                  {canAssignCustomers || GROUP_OWNERS.includes(sorumlu.trim())
                    ? GROUP_OWNERS.map((name) => <option key={name} value={`group:${name}`}>{name}</option>)
                    : null}
                  {ownerDirectoryOptions.map((user) => (
                    <option key={user.id} value={user.id}>{user.full_name} · {user.email}</option>
                  ))}
                </select>
              </label>

              <label className="field">
                <span className="label">Entegrasyon</span>
                <select className="select" value={entegrasyonTipi} onChange={(e) => setEntegrasyonTipi(e.target.value)}>
                  <option value="">Seçiniz</option>
                  {integrationFormOptions.map((name) => (
                    <option key={name || 'empty'} value={name}>{name || 'Seçiniz'}</option>
                  ))}
                </select>
              </label>

              {canManageClassification ? (
                <>
                  <fieldset className="field" disabled={relationshipsLoading} style={{ border: '1px solid var(--border)', borderRadius: 14, padding: 14, margin: 0 }}>
                    <legend className="label" style={{ padding: '0 6px' }}>Firma Rolleri</legend>
                    <div style={{ display: 'grid', gap: 10 }}>
                      <label style={{ display: 'flex', alignItems: 'center', gap: 9, fontWeight: 800 }}>
                        <input type="checkbox" checked={hasCustomerRole} onChange={(e) => setHasCustomerRole(e.target.checked)} /> Müşteri
                      </label>
                      <label style={{ display: 'flex', alignItems: 'center', gap: 9, fontWeight: 800 }}>
                        <input type="checkbox" checked={hasBusinessPartnerRole} onChange={(e) => setHasBusinessPartnerRole(e.target.checked)} /> İş Ortağı
                      </label>
                      <small className="muted">İkisini birlikte seçebilirsin; firma rolleri birbirinden bağımsızdır.</small>
                    </div>
                  </fieldset>
                  <label className="field" style={{ border: '1px solid var(--border)', borderRadius: 14, padding: 14 }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 9, fontWeight: 800 }}>
                      <input type="checkbox" checked={integrationEnabled} onChange={(e) => setIntegrationEnabled(e.target.checked)} /> Entegrasyon Süreci
                    </span>
                    <small className="muted">Açıldığında firma, müşteri veya iş ortağı rolünden bağımsız olarak 14 entegrasyon fazını kullanabilir.</small>
                  </label>
                  {hasBusinessPartnerRole ? (
                    <label className="field">
                      <span className="label">İş Ortağı Türü</span>
                      <select className="select" value={partnerSubtype} disabled={relationshipsLoading} onChange={(e) => {
                        setPartnerSubtype(e.target.value);
                        if (e.target.value === 'Entegrasyon Firması') setIntegrationEnabled(true);
                      }}>
                        <option value="Entegrasyon Firması">Entegrasyon Firması</option>
                        <option value="Donanım Firması">Donanım Firması</option>
                      </select>
                    </label>
                  ) : null}
                  <label className="field">
                    <span className="label">Müşteri Tipi</span>
                    <select className="select" value={customerType} onChange={(e) => setCustomerType(e.target.value)}>
                      {filterOptions.customerTypeOptions.map((item) => (
                        <option key={item.value} value={item.value}>{item.label}</option>
                      ))}
                    </select>
                    {isBusinessPartnerSector(sektor) && !hasBusinessPartnerRole ? (
                      <small className="muted">
                        Sektör İŞ ORTAĞI seçili. Aktivite girişinde iş ortağı fazlarının gelmesi için İş Ortağı rolü açık olmalıdır.
                      </small>
                    ) : null}
                  </label>
                  <label className="field">
                    <span className="label">Pipeline Politikası</span>
                    <select className="select" value={pipelinePolicy} onChange={(e) => setPipelinePolicy(e.target.value)}>
                      {filterOptions.pipelinePolicyOptions.map((item) => (
                        <option key={item.value} value={item.value}>{item.label}</option>
                      ))}
                    </select>
                  </label>
                </>
              ) : null}
            </div>

            {msg ? <div className="message">{msg}</div> : null}

            <div className="actions" style={{ justifyContent: 'flex-end' }}>
              <button className="ghost" onClick={() => setOpen(false)}>Kapat</button>
              <button className="primary" onClick={saveCustomer} disabled={busySave}>
                {busySave ? 'Kaydediliyor...' : 'Kaydet'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}
