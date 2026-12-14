import { NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/http/api-error';

/**
 * Satış/teklif route'ları için catch yanıtı: servislerin bilerek fırlattığı 4xx iş kuralı
 * mesajlarını (status + Türkçe message) korur; 401/403/500 ve beklenmeyen hatalar
 * apiErrorResponse ile normalize edilir (ham DB metni sızmaz, 500 "Yetkisiz" görünmez).
 */
export function routeErrorResponse(error: unknown, fallbackMessage: string) {
  const e = error as { status?: unknown; message?: unknown } | null;
  const status = typeof e?.status === 'number' ? e.status : 0;
  if (status >= 400 && status < 500 && status !== 401 && status !== 403 && typeof e?.message === 'string' && e.message) {
    return NextResponse.json({ message: e.message }, { status });
  }
  return apiErrorResponse(error, fallbackMessage);
}
