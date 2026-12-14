/**
 * fetch sarmalayıcı: ağ hatasında (sunucuya ulaşılamadı) exception yerine 503 + Türkçe
 * `message` içeren Response döner. Böylece çağıran form `!res.ok` dalında busy/saving
 * durumunu sıfırlar ve kullanıcı anlamlı mesaj görür.
 */
export const NETWORK_ERROR_MESSAGE = 'Sunucuya ulaşılamadı; bağlantınızı kontrol edip tekrar deneyin.';

export async function safeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(input, init);
  } catch {
    return new Response(JSON.stringify({ message: NETWORK_ERROR_MESSAGE }), { status: 503, headers: { 'content-type': 'application/json' } });
  }
}
