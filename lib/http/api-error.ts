import { NextResponse } from 'next/server';
import { ZodError, type ZodType } from 'zod';

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: unknown;

  constructor(code: string, message: string, status = 400, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export async function parseJsonBody<T>(request: Request, schema: ZodType<T>): Promise<T> {
  const body = await request.json().catch(() => {
    throw new ApiError('INVALID_JSON', 'İstek gövdesi geçerli JSON olmalıdır.', 400);
  });

  const result = schema.safeParse(body);
  if (!result.success) {
    throw new ApiError(
      'VALIDATION_ERROR',
      validationMessage(result.error),
      400,
      result.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    );
  }
  return result.data;
}

// Teknik alan adı → kullanıcının ekranda gördüğü etiket. Bilinmeyen alan etiketsiz kalır.
const FIELD_LABELS: Record<string, string> = {
  customer_id: 'Müşteri', musteri: 'Müşteri adı', model: 'Model', serial_no: 'Seri no', serials: 'Seri no',
  items: 'Ürünler', product_id: 'Ürün', quantity: 'Adet', unit_price: 'Birim fiyat', price: 'Fiyat', amount: 'Tutar',
  consignment_date: 'Konsinye tarihi', duration_days: 'Konsinye süresi', contact_name: 'İlgili kişi', contact_gsm: 'İlgili kişi GSM',
  note: 'Not', notes: 'Not', status: 'Durum', closed_date: 'Kapanış tarihi', date: 'Tarih', sale_date: 'Satış tarihi',
  activity_date: 'Aktivite tarihi', invoice_date: 'Fatura tarihi', due_date: 'Vade', title: 'Başlık', name: 'Ad', email: 'E-posta',
  phone: 'Telefon', gsm: 'GSM', owner_user_id: 'Sorumlu', user_id: 'Kullanıcı', description: 'Açıklama', city: 'Şehir',
};

function issueLabel(path: PropertyKey[]): string | null {
  for (let i = path.length - 1; i >= 0; i -= 1) {
    const key = path[i];
    if (typeof key === 'string' && FIELD_LABELS[key]) {
      const row = path.slice(0, i).find((p) => typeof p === 'number');
      return typeof row === 'number' ? `${row + 1}. satır ${FIELD_LABELS[key]}` : FIELD_LABELS[key];
    }
  }
  return null;
}

function issueText(issue: ZodError['issues'][number]): string {
  const i = issue as { code: string; message: string; minimum?: number | bigint; maximum?: number | bigint; origin?: string; input?: unknown };
  // Şemada Türkçe özel mesaj yazılmışsa onu kullan.
  if (/[çğıöşüÇĞİÖŞÜ]/.test(i.message) || !/^(Invalid|Too|Expected|Required|String|Number|Unrecognized)/i.test(i.message)) return i.message;
  const isText = i.origin === 'string';
  const isList = i.origin === 'array' || i.origin === 'set';
  switch (i.code) {
    case 'too_small':
      if (i.input === undefined || i.input === null || i.input === '' || (isText && Number(i.minimum) === 1)) return 'zorunlu.';
      if (isList) return `en az ${i.minimum} kayıt olmalı.`;
      return isText ? `en az ${i.minimum} karakter olmalı.` : `en az ${i.minimum} olmalı.`;
    case 'too_big':
      if (isList) return `en fazla ${i.maximum} kayıt olabilir.`;
      return isText ? `en fazla ${i.maximum} karakter olabilir.` : `en fazla ${i.maximum} olabilir.`;
    case 'invalid_type':
      return i.input === undefined || i.input === null ? 'zorunlu.' : 'geçersiz değer.';
    case 'invalid_format':
      return 'biçimi hatalı.';
    case 'invalid_value':
      return 'geçersiz seçim.';
    default:
      return 'geçersiz.';
  }
}

/** İlk hatalı alanı "Alan: sebep" olarak verir; kullanıcı neyi düzelteceğini görür. */
export function validationMessage(error: ZodError): string {
  const issue = error.issues[0];
  if (!issue) return 'Gönderilen alanları kontrol edin.';
  const text = issueText(issue);
  const label = issueLabel(issue.path);
  const custom = text !== 'zorunlu.' && !/^(en |geçersiz|biçimi)/.test(text);
  if (custom) return text;
  return label ? `${label} ${text}` : `Gönderilen alanları kontrol edin (${issue.path.join('.') || 'istek'} ${text.replace(/\.$/, '')}).`;
}

function publicError(error: unknown, fallbackMessage: string) {
  if (error instanceof ApiError) return error;
  if (error instanceof ZodError) {
    return new ApiError('VALIDATION_ERROR', validationMessage(error), 400);
  }

  const candidate = error as { status?: number; code?: string; message?: string } | null;
  if (candidate?.status === 401 || candidate?.message === 'UNAUTHORIZED') {
    return new ApiError('UNAUTHORIZED', 'Oturum açmanız gerekiyor.', 401);
  }
  if (candidate?.status === 403 || candidate?.message === 'FORBIDDEN') {
    return new ApiError('FORBIDDEN', 'Bu işlem için yetkiniz yok.', 403);
  }
  if (candidate?.status === 404) {
    return new ApiError(candidate.code ?? 'NOT_FOUND', candidate.message ?? 'Kayıt bulunamadı.', 404);
  }

  return new ApiError('INTERNAL_ERROR', fallbackMessage, 500);
}

export function apiErrorResponse(error: unknown, fallbackMessage = 'İşlem tamamlanamadı.') {
  const normalized = publicError(error, fallbackMessage);
  const correlationId = crypto.randomUUID();

  if (normalized.status >= 500) {
    console.error('api_error', {
      correlationId,
      code: normalized.code,
      error,
    });
  }

  return NextResponse.json(
    {
      message: normalized.message,
      error: {
        code: normalized.code,
        message: normalized.message,
        correlationId,
        ...(normalized.details ? { details: normalized.details } : {}),
      },
    },
    { status: normalized.status },
  );
}
