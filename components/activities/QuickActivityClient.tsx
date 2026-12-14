'use client';

import { useState, useEffect, useMemo, useRef } from 'react';
import { ACTIVITY_BACKDATE_DAYS, ACTIVITY_DATE_PICKER_ENABLED, activityDateBounds, istanbulDateKey } from '@/lib/activities/activity-date';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import TechnicalContactSelect from './TechnicalContactSelect';
import ActivitySelect from './ActivitySelect';
import { isPureBusinessPartnerRelationship } from '@/lib/activity-channels';
import { POS_TEBLIG_OPTIONS } from '@/lib/pos-teblig';
import { ACTIVITY_NOTE_MAX } from '@/lib/crm';

type Customer = {
  musteri_id: string;
  musteri: string;
  sorumlu: string | null;
  sektor?: string | null;
  report_only?: boolean | null;
  is_business_partner?: boolean | null;
  has_customer_role?: boolean | null;
  has_business_partner_role?: boolean | null;
  has_integration_process?: boolean | null;
  partner_faz_no?: number | null;
  partner_faz_adi?: string | null;
  aktif_faz_no: number | null;
  aktif_faz_adi: string | null;
  son_kalinan_faz_no?: number | null;
  son_kalinan_faz_adi?: string | null;
  son_kalinan_faz_durumu?: string | null;
};

type Faz = {
  faz_no: number;
  asama_adi: string;
};

type Me = {
  id: string;
  email: string;
  role: string;
  full_name: string | null;
  permissions?: string[];
};

const AKTIVITE_TIPLERI = [
  'Online Toplantı',
  'Yerinde Ziyaret',
  'Telefon',
  'E-posta',
  'Teknik Ziyaret',
  'Teknik Online',
  'POM',
  'Entegrasyon Süreci',
  'Diğer'
] as const;

const TECHNICAL_ACTIVITY_TYPES = ['Teknik Ziyaret', 'Teknik Online', 'POM'] as const;

const FAZ_DURUMLARI = [
  'Devam Ediyor',
  'Tamamlandı',
  'İhtiyaç Duyulmadı',
  'Başlamadı'
] as const;

const BEKLEYEN_TARAFLAR = [
  'Müşteri',
  'Müşteri IT',
  'Müşteri (Finance Owner)',
  'PAX RS(Support)'
] as const;

const TECHNICAL_PHASE_REQUIRED_MESSAGE = 'Bu müşteri için faz bilgisi bulunamadı. Lütfen önce account ekibine bilgi veriniz; teknik aktivite girebilmek için müşterinin faz bilgisi olmalıdır.';

type ActivityType = typeof AKTIVITE_TIPLERI[number];
type PhaseStatus = typeof FAZ_DURUMLARI[number];
type WaitingSide = string;

function isTechnicalActivityType(value: string | null | undefined) {
  return TECHNICAL_ACTIVITY_TYPES.includes(value as typeof TECHNICAL_ACTIVITY_TYPES[number]);
}

function canCreateTechnicalActivity(me: Me | null) {
  return Boolean(me?.permissions?.includes('activity.technical.create'));
}

function isPhaseOptionalCustomer(customer: Customer | null) {
  // İstisna kişi adı veya sektör adına göre türetilmez. Yalnız backend'in açık
  // müşteri politikası işareti UI davranışını değiştirebilir.
  return Boolean(customer?.report_only);
}

function coercePhaseStatus(value: string | null | undefined): PhaseStatus {
  const raw = String(value ?? '').trim();
  if (raw === 'Tamamlandı') return 'Tamamlandı';
  if (raw === 'İhtiyaç Duyulmadı' || raw === 'İhtiyaç duyulmadı') return 'İhtiyaç Duyulmadı';
  if (raw === 'Başlamadı') return 'Başlamadı';
  return 'Devam Ediyor';
}

export default function QuickActivityClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const editId = (searchParams.get('edit') || '').trim();
  
  const [me, setMe] = useState<Me | null>(null);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [customerSearch, setCustomerSearch] = useState('');
  const [debouncedCustomerSearch, setDebouncedCustomerSearch] = useState('');
  const [customerLoading, setCustomerLoading] = useState(false);
  const [fazlar, setFazlar] = useState<Faz[]>([]);
  const [partnerFazlar, setPartnerFazlar] = useState<Faz[]>([]);
  const [loading, setLoading] = useState(true);
  
  const [musteriId, setMusteriId] = useState('');
  const [contactSelection, setContactSelection] = useState<{ customerId: string; id: string | null } | null>(null);
  const [originalContact, setOriginalContact] = useState<{ customerId: string; id: string | null } | null>(null);
  const [originalActivityContext, setOriginalActivityContext] = useState<'customer' | 'business_partner' | null>(null);
  const [aktiviteTipi, setAktiviteTipi] = useState<ActivityType>('Online Toplantı');
  const [fazNo, setFazNo] = useState<number | null>(null);
  const [fazDurum, setFazDurum] = useState<PhaseStatus>('Devam Ediyor');
  const [bekleyenTaraf, setBekleyenTaraf] = useState<WaitingSide | ''>('');
  const [waitingSideOptions, setWaitingSideOptions] = useState<string[]>([...BEKLEYEN_TARAFLAR]);
  const [notlar, setNotlar] = useState('');
  // Aktivite tarihi: varsayılan bugün; en fazla 2 gün geriye (Çağdaş Bey 07.09 — ara yol).
  const dateBounds = useMemo(() => activityDateBounds(), []);
  const [aktiviteTarihi, setAktiviteTarihi] = useState(() => istanbulDateKey());
  
  const [sonrakiAksiyonVar, setSonrakiAksiyonVar] = useState(true);
  const [sonrakiTarih, setSonrakiTarih] = useState('');
  const [sonrakiTip, setSonrakiTip] = useState<ActivityType>('Online Toplantı');
  const [sonrakiNot, setSonrakiNot] = useState('');
  
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [editLoading, setEditLoading] = useState(false);
  const [editReady, setEditReady] = useState(false);
  const [phaseMetaLoading, setPhaseMetaLoading] = useState(false);
  const [partnerActivityAccess, setPartnerActivityAccess] = useState({ can_view: false, can_create: false, can_change_phase: false });
  const initialSelectionApplied = useRef(false);

  const canCreateTechnical = canCreateTechnicalActivity(me);
  const selectedCustomer = useMemo(
    () => customers.find(c => c.musteri_id === musteriId) || null,
    [customers, musteriId]
  );
  const visibleActivityTypes = useMemo(() => {
    return AKTIVITE_TIPLERI.filter((tip) =>
      (!isTechnicalActivityType(tip) || canCreateTechnical) &&
      (tip !== 'Entegrasyon Süreci' || (partnerActivityAccess.can_view && (Boolean(selectedCustomer?.has_integration_process) || (Boolean(editId) && originalActivityContext === 'business_partner')))),
    );
  }, [canCreateTechnical, editId, originalActivityContext, partnerActivityAccess.can_view, selectedCustomer?.has_integration_process]);
  const visibleNextActivityTypes = useMemo(() => visibleActivityTypes.filter((tip) => !isTechnicalActivityType(tip) && tip !== 'Entegrasyon Süreci'), [visibleActivityTypes]);
  const isTechnicalActivity = isTechnicalActivityType(aktiviteTipi);
  const isPartnerActivityType = aktiviteTipi === 'Entegrasyon Süreci';

  useEffect(() => {
    const loadData = async () => {
      try {
        const [meRes, customersRes, fazRes, partnerFazRes, activityOptionsRes] = await Promise.all([
          fetch('/api/me', { cache: 'no-store' }),
          fetch('/api/activities/customers?all=1&pick=1&limit=5000', { cache: 'no-store' }),
          fetch('/api/faz/list', { cache: 'no-store' }),
          fetch('/api/faz/list?type=business-partner', { cache: 'no-store' }),
          fetch('/api/activities/options', { cache: 'no-store' })
        ]);

        if (meRes.ok) {
          const data = await meRes.json();
          setMe(data.me || null);
        }

        if (customersRes.ok) {
          const data = await customersRes.json();
          setCustomers(data.rows || []);
        }

        if (fazRes.ok) {
          const data = await fazRes.json();
          setFazlar((data.fazlar || []).sort((a: Faz, b: Faz) => a.faz_no - b.faz_no));
        }

        if (partnerFazRes.ok) {
          const data = await partnerFazRes.json();
          setPartnerFazlar((data.fazlar || []).sort((a: Faz, b: Faz) => a.faz_no - b.faz_no));
        }

        if (activityOptionsRes.ok) {
          const data = await activityOptionsRes.json();
          const values = (data.waitingSideOptions ?? []).map((item: { value?: string }) => String(item.value ?? '').trim()).filter(Boolean);
          if (values.length) setWaitingSideOptions(values);
          setPartnerActivityAccess(data.businessPartnerActivityAccess ?? { can_view: false, can_create: false, can_change_phase: false });
        }
      } catch (err) {
        console.error('Data yükleme hatası:', err);
      } finally {
        setLoading(false);
      }
    };

    loadData();
  }, []);

  useEffect(() => {
    if (loading || initialSelectionApplied.current) return;
    initialSelectionApplied.current = true;
    const requestedCustomerId = String(searchParams.get('customer_id') ?? '').trim();
    const requestedType = String(searchParams.get('activity_type') ?? '').trim();
    if (requestedCustomerId) setMusteriId(requestedCustomerId);
    if (requestedType === 'Entegrasyon Süreci' || requestedType === 'İş Ortaklığı Aktivitesi') {
      setAktiviteTipi('Entegrasyon Süreci');
    }
  }, [loading, searchParams]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedCustomerSearch(customerSearch.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [customerSearch]);

  useEffect(() => {
    let cancelled = false;
    const loadCustomers = async () => {
      setCustomerLoading(true);
      try {
        const params = new URLSearchParams({ all: '1', pick: '1', limit: '5000' });
        if (debouncedCustomerSearch) params.set('q', debouncedCustomerSearch);
        if (musteriId) params.set('id', musteriId);
        const res = await fetch(`/api/activities/customers?${params.toString()}`, { cache: 'no-store' });
        const data = await res.json().catch(() => ({}));
        if (!cancelled && res.ok) setCustomers(data.rows || []);
      } finally {
        if (!cancelled) setCustomerLoading(false);
      }
    };
    void loadCustomers();
    return () => { cancelled = true; };
  }, [debouncedCustomerSearch, musteriId]);

  useEffect(() => {
    if (!visibleActivityTypes.includes(aktiviteTipi)) {
      setAktiviteTipi(visibleActivityTypes[0] ?? 'Online Toplantı');
    }
    if (!visibleNextActivityTypes.includes(sonrakiTip)) {
      setSonrakiTip(visibleNextActivityTypes[0] ?? 'Online Toplantı');
    }
  }, [aktiviteTipi, sonrakiTip, visibleActivityTypes, visibleNextActivityTypes]);

  useEffect(() => {
    if (editId) return;
    const preferredFaz = selectedCustomer?.son_kalinan_faz_no ?? selectedCustomer?.aktif_faz_no ?? null;
    setFazNo(preferredFaz != null ? Number(preferredFaz) : null);
  }, [selectedCustomer, editId]);

  useEffect(() => {
    if (!isTechnicalActivity) return;
    setSonrakiAksiyonVar(false);
    const preferredFaz = selectedCustomer?.son_kalinan_faz_no ?? selectedCustomer?.aktif_faz_no ?? null;
    setFazNo(preferredFaz != null ? Number(preferredFaz) : null);
    if (selectedCustomer?.son_kalinan_faz_durumu) {
      setFazDurum(coercePhaseStatus(selectedCustomer.son_kalinan_faz_durumu));
    }
  }, [isTechnicalActivity, selectedCustomer]);

  // Salt İş Ortağı firma (organization_roles'ta business_partner rolü var, customer rolü yok):
  // bu firmanın "müşteri" bağlamında bir satış süreci yok, tüm aktiviteler İş Ortağı faz
  // listesini kullanmalı — Aktivite Tipi "Entegrasyon Süreci" olsun olmasın (Sinan, 16.09).
  // Çift rollü firmalarda (hem customer hem business_partner) davranış DEĞİŞMEDİ: hangi
  // bağlamda işlem yapıldığı yine Aktivite Tipi ile seçilir (aksi halde bir firmanın hem
  // müşteri hem iş ortağı fazı birbirine karışır).
  const isPureBusinessPartnerCustomer = isPureBusinessPartnerRelationship({
    hasCustomerRole: selectedCustomer?.has_customer_role,
    hasBusinessPartnerRole: selectedCustomer?.has_business_partner_role || selectedCustomer?.is_business_partner,
  });
  const usesBusinessPartnerContext = isPartnerActivityType || isPureBusinessPartnerCustomer;
  const phaseOptionalCustomer = !isPartnerActivityType && isPhaseOptionalCustomer(selectedCustomer);
  const phaseOptions = usesBusinessPartnerContext ? partnerFazlar : fazlar;
  const phaseOptionalTechnicalCustomer = isTechnicalActivity && phaseOptionalCustomer;

  useEffect(() => {
    if (usesBusinessPartnerContext) {
      const partnerPhase = selectedCustomer?.partner_faz_no ?? null;
      setFazNo(partnerPhase != null ? Number(partnerPhase) : null);
      setSonrakiAksiyonVar(false);
    }
  }, [usesBusinessPartnerContext, selectedCustomer]);

  useEffect(() => {
    if (!musteriId || fazNo == null) return;
    let cancelled = false;
    const loadPhaseMeta = async () => {
      setPhaseMetaLoading(true);
      try {
        const activityContext = usesBusinessPartnerContext ? 'business_partner' : 'customer';
        const res = await fetch(`/api/activities/meta?musteri_id=${encodeURIComponent(musteriId)}&faz_no=${encodeURIComponent(String(fazNo))}&activity_context=${activityContext}`, { cache: 'no-store' });
        const data = await res.json().catch(() => ({}));
        if (!cancelled && res.ok) {
          if (data?.durum) setFazDurum(coercePhaseStatus(data.durum));
          if (data?.partner_owner) {
            const latestWaitingSide = String(data.partner_owner).trim();
            setBekleyenTaraf(latestWaitingSide as WaitingSide);
            setWaitingSideOptions((current) => current.includes(latestWaitingSide) ? current : [...current, latestWaitingSide]);
          }
        }
      } finally {
        if (!cancelled) setPhaseMetaLoading(false);
      }
    };
    void loadPhaseMeta();
    return () => {
      cancelled = true;
    };
  }, [musteriId, fazNo, usesBusinessPartnerContext]);

  useEffect(() => {
    if (!editId) {
      setEditReady(true);
      return;
    }

    let cancelled = false;

    const loadEditRecord = async () => {
      setEditLoading(true);
      setError('');
      try {
        const res = await fetch(`/api/activities/detail?activity_id=${encodeURIComponent(editId)}`, { cache: 'no-store' });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.row) {
          throw new Error(data?.message || 'Aktivite detayı alınamadı');
        }
        if (cancelled) return;

        const row = data.row;
        setMusteriId(String(row.musteri_id ?? ''));
        setOriginalContact({ customerId: String(row.musteri_id ?? ''), id: row.technical_contact_id || null });
        setOriginalActivityContext(row.activity_context === 'business_partner' ? 'business_partner' : 'customer');
        setContactSelection(null);
        setFazNo(row.faz_no != null ? Number(row.faz_no) : null);
        setAktiviteTipi((row.activity_label === 'İş Ortaklığı Aktivitesi' ? 'Entegrasyon Süreci' : (row.activity_label || 'Diğer')) as ActivityType);
        setFazDurum(coercePhaseStatus(row.activity_status || 'Devam Ediyor'));
        setBekleyenTaraf(((row.partner_owner || '') as WaitingSide | ''));
        setNotlar(String(row.notlar ?? ''));
        setAktiviteTarihi(String(row.aktivite_tarihi ?? '').slice(0, 10) || istanbulDateKey());
        setSonrakiAksiyonVar(false);
        setSonrakiTarih('');
        setSonrakiTip('Online Toplantı');
        setSonrakiNot('');
        setEditReady(true);
      } catch (err: any) {
        if (!cancelled) {
          setError(err?.message || 'Aktivite yüklenemedi');
          setEditReady(true);
        }
      } finally {
        if (!cancelled) setEditLoading(false);
      }
    };

    void loadEditRecord();
    return () => {
      cancelled = true;
    };
  }, [editId]);

  // Super admin may open a customer's first phase with a technical activity; others still need account's phase.
  const customerHasPhase = (selectedCustomer?.son_kalinan_faz_no ?? selectedCustomer?.aktif_faz_no ?? null) != null;
  const adminPicksPhase = isTechnicalActivity && !phaseOptionalTechnicalCustomer && !customerHasPhase && me?.role === 'super_admin';
  const technicalLocked = isTechnicalActivity && !adminPicksPhase;
  const technicalMissingPhase = isTechnicalActivity && !phaseOptionalTechnicalCustomer && !fazNo && !adminPicksPhase;
  const missingPartnerRelationship = isPartnerActivityType && !selectedCustomer?.has_integration_process && !(Boolean(editId) && originalActivityContext === 'business_partner');

  // EFT-POS / 507: firm without a choice must pick one here (new activities only; banks exempt).
  const [posRequired, setPosRequired] = useState(false);
  const [posTeblig, setPosTeblig] = useState('');
  useEffect(() => {
    setPosRequired(false);
    setPosTeblig('');
    if (!musteriId || editId) return;
    let alive = true;
    fetch(`/api/crm/pos-teblig?musteriId=${encodeURIComponent(musteriId)}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (alive && d) setPosRequired(Boolean(d.required)); })
      .catch(() => {});
    return () => { alive = false; };
  }, [musteriId, editId]);

  useEffect(() => {
    if (phaseOptionalCustomer) {
      setSonrakiAksiyonVar(false);
      setFazNo(null);
      setBekleyenTaraf('');
    }
  }, [phaseOptionalCustomer]);

  // Kaydet neden pasif: ilk eksik alanı kullanıcıya söyler (sunucu kurallarıyla aynı).
  const missingReason = useMemo((): string | null => {
    if (!editReady) return 'Aktivite bilgileri yükleniyor...';
    if (!musteriId) return 'Müşteri seçin.';
    if (missingPartnerRelationship) return 'Bu firma için iş ortağı ilişkisi tanımlı değil.';
    if (!aktiviteTipi) return 'Aktivite tipi seçin.';
    if (!notlar.trim()) return 'Not yazın.';
    if (notlar.trim().length > ACTIVITY_NOTE_MAX) return `Not en fazla ${ACTIVITY_NOTE_MAX} karakter olabilir.`;
    if (posRequired && !posTeblig) return 'Bu firma için EFT-POS / 507 seçimi zorunlu.';
    const needsPhase = isTechnicalActivity ? !phaseOptionalTechnicalCustomer : !phaseOptionalCustomer;
    if (needsPhase && fazNo === null) return 'Faz seçin.';
    if (needsPhase && !fazDurum) return 'Faz durumu seçin.';
    if (needsPhase && !bekleyenTaraf) return 'Bekleyen taraf seçin.';
    if (isTechnicalActivity && !canCreateTechnical) return 'Teknik aktivite girme yetkiniz yok.';
    if (isPartnerActivityType && (!partnerActivityAccess.can_create || !partnerActivityAccess.can_change_phase)) return 'Entegrasyon Süreci aktivitesi girme yetkiniz yok.';
    if (!phaseOptionalCustomer && sonrakiAksiyonVar) {
      if (!sonrakiTarih) return 'Sonraki aksiyon tarihini seçin.';
      if (!sonrakiTip) return 'Sonraki aksiyon tipini seçin.';
      if (isTechnicalActivityType(sonrakiTip)) return 'Teknik aktivite sonraki aksiyon olarak planlanamaz.';
      if (sonrakiNot.trim().length > ACTIVITY_NOTE_MAX) return `Sonraki aksiyon notu en fazla ${ACTIVITY_NOTE_MAX} karakter olabilir.`;
    }
    return null;
  }, [sonrakiNot, editReady, musteriId, aktiviteTipi, fazNo, fazDurum, bekleyenTaraf, notlar, isTechnicalActivity, isPartnerActivityType, partnerActivityAccess, phaseOptionalCustomer, phaseOptionalTechnicalCustomer, canCreateTechnical, sonrakiAksiyonVar, sonrakiTarih, sonrakiTip, missingPartnerRelationship, posRequired, posTeblig]);
  const isValid = missingReason === null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (technicalMissingPhase) {
      setError(TECHNICAL_PHASE_REQUIRED_MESSAGE);
      return;
    }
    if (saving) return;
    if (missingReason) { setError(missingReason); return; }

    setSaving(true);
    setError('');

    try {
      const payload = {
        ...(editId ? { activity_id: editId } : {}),
        musteri_id: musteriId,
        activity_context: usesBusinessPartnerContext ? 'business_partner' : 'customer',
        ...(isPartnerActivityType && contactSelection?.customerId === musteriId ? { technical_contact_id: contactSelection.id } : {}),
        faz_no: fazNo,
        kanal: aktiviteTipi,
        faz_durum: fazDurum,
        bekleyen_taraf: bekleyenTaraf,
        notlar: notlar.trim(),
        ...(posRequired ? { pos_teblig: posTeblig } : {}),
        ...(ACTIVITY_DATE_PICKER_ENABLED || editId ? { aktivite_tarihi: aktiviteTarihi } : {}),
        ...(!isTechnicalActivity && !phaseOptionalCustomer && sonrakiAksiyonVar && {
          plan: {
            hedef_tarihi: sonrakiTarih,
            hedef_aktivite: sonrakiTip,
            hedef_not: sonrakiNot.trim(),
            hedef_faz_no: fazNo,
          }
        })
      };

      const res = await fetch('/api/activities/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      const text = await res.text();
      let data: any = {};
      try {
        data = text ? JSON.parse(text) : {};
      } catch {
        throw new Error('Sunucudan beklenmeyen bir cevap geldi. Aktivite kaydedilmemiş olabilir; listeyi kontrol edip tekrar deneyin.');
      }

      if (!res.ok) {
        throw new Error(data.message || (editId ? 'Aktivite güncellenemedi.' : 'Aktivite kaydedilemedi.'));
      }

      router.refresh();
      router.replace('/crm/activities');
    } catch (err: any) {
      setError(err?.message || 'Aktivite kaydedilemedi. Bağlantınızı kontrol edip tekrar deneyin.');
      setSaving(false);
    }
  };

  if (loading || editLoading) {
    return (
      <div className="pax-page-container">
        <div className="pax-card pax-loading" style={{ padding: 60, textAlign: 'center' }}>
{editId ? 'Aktivite yükleniyor...' : 'Yükleniyor...'}
        </div>
      </div>
    );
  }

  return (
    <>
      {editId ? (
        <div className="pax-card" style={{ marginBottom: 16, padding: 16, background: 'var(--surface-2)' }}>
          <strong>Düzenleme modu</strong> · Seçilen aktivite güncellenecek.
        </div>
      ) : null}
      <form onSubmit={handleSubmit}>
        <div className="pax-card" style={{ display: 'grid', gap: 20 }}>
          {error && (
            <div style={{ padding: 16, background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 'var(--radius-md)', color: '#991b1b', fontSize: 14 }}>
              {error}
            </div>
          )}

          <div>
            <label className="pax-label" style={{ display: 'block', marginBottom: 8 }}>Müşteri *</label>
            <input
              type="search"
              className="pax-input"
              value={customerSearch}
              onChange={(e) => setCustomerSearch(e.target.value)}
              placeholder="Müşteri / iş ortağı ara..."
              style={{ width: '100%', minHeight: 44, fontSize: 15, marginBottom: 8 }}
            />
            <ActivitySelect
              value={musteriId}
              disabled={!!editId}
              label="Müşteri"
              onValueChange={(value) => {
                const nextMusteriId = value;
                setMusteriId(nextMusteriId);
                setContactSelection(null);
                setBekleyenTaraf('');
                if (!editId) {
                  const nextCustomer = customers.find(c => c.musteri_id === nextMusteriId) || null;
                  const preferredFaz = nextCustomer?.son_kalinan_faz_no ?? nextCustomer?.aktif_faz_no ?? null;
                  setFazNo(preferredFaz != null ? Number(preferredFaz) : null);
                }
              }}
              className="pax-input"
              required
              style={{ width: '100%', minHeight: 48, fontSize: 16 }}
            >
              <option value="">{customerLoading ? 'Müşteriler aranıyor...' : 'Müşteri seçin...'}</option>
              {customers.map(c => (
                <option key={c.musteri_id} value={c.musteri_id}>{c.musteri} {c.sorumlu && `(${c.sorumlu})`}</option>
              ))}
            </ActivitySelect>
            {customerSearch && !customerLoading && customers.length === 0 ? (
              <div style={{ marginTop: 8, fontSize: 13, color: 'var(--text-3)' }}>Sonuç bulunamadı. Müşteri adı, sorumlu veya sektörle tekrar deneyin.</div>
            ) : null}
            {selectedCustomer && (
              <div style={{ marginTop: 8, fontSize: 13, color: 'var(--text-3)', display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                <span>Sorumlu: {selectedCustomer.sorumlu || 'Atanmadı'}</span>
                {(selectedCustomer.son_kalinan_faz_no ?? selectedCustomer.aktif_faz_no) != null && (
                  <span>Faz: {selectedCustomer.son_kalinan_faz_no ?? selectedCustomer.aktif_faz_no} - {selectedCustomer.son_kalinan_faz_adi ?? selectedCustomer.aktif_faz_adi ?? 'Faz adı yok'}</span>
                )}
              </div>
            )}
            {posRequired ? (
              <div style={{ marginTop: 12, padding: 12, borderRadius: 10, border: '1px solid rgba(245,158,11,0.55)', background: 'rgba(245,158,11,0.08)' }}>
                <label className="pax-label" style={{ display: 'block', marginBottom: 6 }}>EFT-POS / 507 *</label>
                <div style={{ fontSize: 12, color: 'var(--text-3)', marginBottom: 8 }}>Bu firma için henüz seçilmemiş. Bir kez seçin, firmaya kaydedilir.</div>
                <ActivitySelect value={posTeblig} label="EFT-POS / 507" onValueChange={(value) => setPosTeblig(String(value))} className="pax-input" required style={{ width: '100%', minHeight: 48, fontSize: 16 }}>
                  <option value="">Seçin...</option>
                  {POS_TEBLIG_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </ActivitySelect>
              </div>
            ) : null}
          </div>

          <div>
            {isPartnerActivityType && musteriId && <TechnicalContactSelect
              key={musteriId} customerId={musteriId}
              value={contactSelection?.customerId === musteriId ? contactSelection.id : originalContact?.customerId === musteriId ? originalContact.id : null}
              originalId={originalContact?.customerId === musteriId ? originalContact.id : null}
              onChange={id => setContactSelection({ customerId: musteriId, id })}
            />}
            <label className="pax-label" style={{ display: 'block', marginBottom: 8, marginTop: 16 }}>Aktivite Tipi *</label>
            <ActivitySelect value={aktiviteTipi} label="Aktivite Tipi" onValueChange={(value) => setAktiviteTipi(value as ActivityType)} className="pax-input" required style={{ width: '100%', minHeight: 48, fontSize: 16 }}>
              {visibleActivityTypes.map(tip => <option key={tip} value={tip}>{tip}</option>)}
            </ActivitySelect>
          </div>

          {ACTIVITY_DATE_PICKER_ENABLED ? (
          <div>
            <label className="pax-label" style={{ display: 'block', marginBottom: 8 }}>Aktivite Tarihi *</label>
            <input
              type="date"
              value={aktiviteTarihi}
              min={editId ? undefined : dateBounds.min}
              max={dateBounds.max}
              onChange={(e) => setAktiviteTarihi(e.target.value)}
              className="pax-input"
              required
              style={{ width: '100%', minHeight: 48, fontSize: 16 }}
            />
            <small className="muted">
              {aktiviteTarihi && aktiviteTarihi < dateBounds.max
                ? `Geçmiş güne giriliyor — kayıt "geç girildi" olarak işaretlenir.`
                : `Varsayılan bugün; en fazla ${ACTIVITY_BACKDATE_DAYS} gün geriye girilebilir, ileri tarih girilemez.`}
            </small>
          </div>
          ) : null}

          {missingPartnerRelationship && <div style={{ padding: 14, background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: 'var(--radius-md)', color: '#9a3412' }}>
            Bu firma için Entegrasyon Süreci açık değil. Önce <Link href={`/crm/${musteriId}#company-relations`}>firma kartından entegrasyon yeteneğini açın</Link>.
          </div>}

          {technicalMissingPhase && (
            <div style={{ padding: 14, background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: 'var(--radius-md)', color: '#9a3412', fontSize: 14 }}>
              {TECHNICAL_PHASE_REQUIRED_MESSAGE}
            </div>
          )}

          <div>
            <label className="pax-label" style={{ display: 'block', marginBottom: 8 }}>Faz {phaseOptionalCustomer ? '' : '*'} {technicalLocked && !phaseOptionalCustomer ? '(otomatik / değiştirilemez)' : ''}</label>
            <ActivitySelect value={fazNo || ''} label="Faz" onValueChange={(value) => setFazNo(value ? Number(value) : null)} className="pax-input" required={!phaseOptionalCustomer} disabled={technicalLocked || phaseOptionalCustomer} style={{ width: '100%', minHeight: 48, fontSize: 16, opacity: (technicalLocked || phaseOptionalCustomer) ? 0.75 : 1 }}>
              <option value="">Faz seçin...</option>
              {phaseOptions.map(f => <option key={f.faz_no} value={f.faz_no}>{f.faz_no} - {f.asama_adi}</option>)}
            </ActivitySelect>
          </div>

          <div>
            <label className="pax-label" style={{ display: 'block', marginBottom: 8 }}>Faz Durum {phaseOptionalCustomer ? '' : '*'} {technicalLocked && !phaseOptionalCustomer ? '(otomatik / değiştirilemez)' : ''}</label>
            <ActivitySelect value={fazDurum} label="Faz Durum" onValueChange={(value) => setFazDurum(value as PhaseStatus)} className="pax-input" required={!phaseOptionalCustomer} disabled={technicalLocked || phaseOptionalCustomer} style={{ width: '100%', minHeight: 48, fontSize: 16, opacity: (technicalLocked || phaseOptionalCustomer) ? 0.75 : 1 }}>
              {FAZ_DURUMLARI.map(durum => <option key={durum} value={durum}>{durum}</option>)}
            </ActivitySelect>
          </div>

          <div>
            <label className="pax-label" style={{ display: 'block', marginBottom: 8 }}>Bekleyen Taraf {phaseOptionalCustomer ? '' : '*'} {technicalLocked && !phaseOptionalCustomer ? '(otomatik / değiştirilemez)' : ''}</label>
            <ActivitySelect value={bekleyenTaraf} label="Bekleyen Taraf" onValueChange={(value) => setBekleyenTaraf(value as WaitingSide)} className="pax-input" required={!phaseOptionalCustomer} disabled={technicalLocked || phaseOptionalCustomer} style={{ width: '100%', minHeight: 48, fontSize: 16, opacity: (technicalLocked || phaseOptionalCustomer) ? 0.75 : 1 }}>
              <option value="">Seçin...</option>
              {waitingSideOptions.map(taraf => <option key={taraf} value={taraf}>{taraf}</option>)}
            </ActivitySelect>
            {phaseMetaLoading && <div style={{ marginTop: 6, fontSize: 12, color: 'var(--text-3)' }}>Faz bilgileri alınıyor...</div>}
          </div>

          <div>
            <label className="pax-label" style={{ display: 'block', marginBottom: 8 }}>Notlar *</label>
            <textarea value={notlar} onChange={(e) => setNotlar(e.target.value)} className="pax-input" required maxLength={ACTIVITY_NOTE_MAX} rows={4} placeholder="Görüşme notlarını buraya yazın..." style={{ width: '100%', minHeight: 120, fontSize: 16, resize: 'vertical', padding: 12 }} />
          </div>

          {!isTechnicalActivity && !phaseOptionalCustomer && (
            <div style={{ borderTop: '1px solid var(--border)', paddingTop: 20, marginTop: 10 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 12, cursor: 'pointer', fontSize: 15, fontWeight: 600 }}>
                <input type="checkbox" checked={sonrakiAksiyonVar} onChange={(e) => setSonrakiAksiyonVar(e.target.checked)} style={{ width: 20, height: 20, cursor: 'pointer' }} />
                Sonraki aksiyon planla
              </label>
            </div>
          )}

          {!isTechnicalActivity && !phaseOptionalCustomer && sonrakiAksiyonVar && (
            <div style={{ display: 'grid', gap: 16, padding: 16, background: 'var(--surface-2)', borderRadius: 'var(--radius-md)' }}>
              <div>
                <label className="pax-label" style={{ display: 'block', marginBottom: 8 }}>Tarih *</label>
                <input type="date" value={sonrakiTarih} onChange={(e) => setSonrakiTarih(e.target.value)} className="pax-input" required={sonrakiAksiyonVar} style={{ width: '100%', minHeight: 48, fontSize: 16 }} />
              </div>
              <div>
                <label className="pax-label" style={{ display: 'block', marginBottom: 8 }}>Aktivite Tipi *</label>
                <ActivitySelect value={sonrakiTip} label="Sonraki Aktivite Tipi" onValueChange={(value) => setSonrakiTip(value as ActivityType)} className="pax-input" required={sonrakiAksiyonVar} style={{ width: '100%', minHeight: 48, fontSize: 16 }}>
                  {visibleNextActivityTypes.map(tip => <option key={tip} value={tip}>{tip}</option>)}
                </ActivitySelect>
              </div>
              <div>
                <label className="pax-label" style={{ display: 'block', marginBottom: 8 }}>Not (Opsiyonel)</label>
                <textarea value={sonrakiNot} onChange={(e) => setSonrakiNot(e.target.value)} className="pax-input" maxLength={ACTIVITY_NOTE_MAX} rows={2} placeholder="Sonraki aksiyonla ilgili not..." style={{ width: '100%', fontSize: 16, resize: 'vertical', padding: 12 }} />
              </div>
            </div>
          )}

          {missingReason && !saving && !technicalMissingPhase && (
            <div role="status" style={{ fontSize: 13, color: 'var(--text-3)' }}>{missingReason}</div>
          )}
          <div style={{ display: 'flex', gap: 12, paddingTop: 12, borderTop: '1px solid var(--border)' }}>
            <Link href="/crm/activities" className="pax-btn pax-btn-secondary" style={{ flex: 1 }}>İptal</Link>
            <button type="submit" disabled={!isValid || saving || technicalMissingPhase} className="pax-btn pax-btn-primary" style={{ flex: 2 }}>
{saving ? 'Kaydediliyor...' : editId ? '💾 Güncelle' : '💾 Kaydet'}
            </button>
          </div>
        </div>
      </form>
    </>
  );
}
