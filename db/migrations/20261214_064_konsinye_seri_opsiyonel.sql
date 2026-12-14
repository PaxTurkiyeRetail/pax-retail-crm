-- 064: Konsinye — seri no opsiyonel. Bir müşteriye birden çok ürün adet ile girilir;
-- seri no bilinmiyorsa boş kalır (her adet yine ayrı satır). Veri değişmez, yalnız NOT NULL kalkar.
-- Varsayılan konsinye süresi 90 gün.
alter table public.crm_consignments alter column serial_no drop not null;
alter table public.crm_consignments alter column duration_days set default 90;
