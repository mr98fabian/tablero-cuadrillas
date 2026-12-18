/** SyncNet del navegador: fetch same-origin (manda la cookie httpOnly) a /api/fb/* y PUT directo a Storage. */
import type { MediaSignResponse, PullPage, SyncItem, SyncResponse } from './shared/protocol';
import { NetError, type SyncNet } from './core/sync';

async function call<T>(path: string, init: RequestInit = {}, timeoutMs = 20000): Promise<T> {
  let r: Response;
  try {
    r = await fetch(path, { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(timeoutMs), ...init });
  } catch {
    throw new NetError('offline', 'Sin señal');
  }
  if (r.status === 401) throw new NetError('unauthorized', 'Sesión revocada');
  if (!r.ok) throw new NetError('server', `El servidor respondió ${r.status}`);
  return (await r.json()) as T;
}

const jsonPost = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export const browserNet: SyncNet = {
  async ping() {
    try {
      const r = await fetch('/api/fb/ping', { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(8000) });
      if (r.status === 401) return 'unauthorized';
      return r.ok ? 'ok' : 'offline';
    } catch {
      return 'offline';
    }
  },
  mediaSign: (m) => call<MediaSignResponse>('/api/fb/media-sign', jsonPost(m)),
  async upload(url, blob, mime) {
    let r: Response;
    try {
      r = await fetch(url, {
        method: 'PUT', body: blob, signal: AbortSignal.timeout(120000),
        headers: { 'content-type': mime, 'x-upsert': 'false', 'cache-control': 'max-age=3600' },
      });
    } catch {
      throw new NetError('offline', 'Se cortó la subida');
    }
    if (r.ok) return 'ok';
    const text = await r.text().catch(() => '');
    if (r.status === 409 || /already exists|"409"/i.test(text)) return 'exists';
    if (r.status >= 500) throw new NetError('server', `Storage respondió ${r.status}`);
    if (r.status === 400 && /expired|signature|jwt/i.test(text)) throw new NetError('server', 'URL firmada vencida');
    return 'rejected';
  },
  sync: (items: SyncItem[]) => call<SyncResponse>('/api/fb/sync', jsonPost({ items }), 30000),
  pull: (since: number, limit: number) => call<PullPage>(`/api/fb/pull?since=${since}&limit=${limit}`),
};

export async function mediaUrl(id: string): Promise<string | null> {
  try {
    return (await call<{ url: string }>(`/api/fb/media-url?id=${encodeURIComponent(id)}`)).url;
  } catch {
    return null;
  }
}
