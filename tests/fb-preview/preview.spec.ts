/**
 * E2E de la puerta /f/ contra un PREVIEW DEPLOYMENT REAL de Vercel (el middleware no corre en vite preview).
 * Requiere (solo en la terminal, nunca en archivos):
 *   FB_PREVIEW_URL     https://<deployment>.vercel.app
 *   FB_PREVIEW_TOKEN   el token del link configurado para ese entorno (Preview)
 *   VERCEL_BYPASS      (si el preview tiene Vercel Authentication) secreto «Protection Bypass for Automation»
 *   FB_PREVIEW_WRITE=1 (opcional) también prueba sync idempotente escribiendo 1 entrada ficticia «[e2e preview]».
 *   npx playwright test -c playwright.fb-preview.config.ts
 */
import { test, expect, request as pwRequest } from 'playwright/test';

const URL_ = process.env.FB_PREVIEW_URL;
const TOKEN = process.env.FB_PREVIEW_TOKEN;
const BYPASS = process.env.VERCEL_BYPASS;
test.skip(!URL_ || !TOKEN, 'Falta FB_PREVIEW_URL / FB_PREVIEW_TOKEN');
const headers = BYPASS ? { 'x-vercel-protection-bypass': BYPASS } : undefined;

test('middleware real: 404 idéntico + noindex; token → 302 + cookie; shell, manifest y ping solo con cookie', async () => {
  const anon = await pwRequest.newContext({ baseURL: URL_, extraHTTPHeaders: headers });
  const norm = (s: string) => s.replace(/\n\n[^\n]+\n$/, '\n\nID\n');
  const outs = [];
  for (const u of ['/f/', '/f', '/f/ESTE-NO-ES-EL-TOKEN-aaaaaaaaaaaaaaaaaaaa', '/f/x/y', '/f/manifest.webmanifest']) {
    const r = await anon.get(u, { maxRedirects: 0 });
    expect(r.status(), u).toBe(404);
    expect(r.headers()['content-type']).toBe('text/plain; charset=utf-8');
    expect(r.headers()['x-robots-tag']).toContain('noindex');
    outs.push(norm(await r.text()));
  }
  expect(new Set(outs).size).toBe(1);
  const plain404 = await anon.get('/no-existe-esta-ruta-xyz', { maxRedirects: 0 });
  expect(norm(await plain404.text())).toBe(outs[0]); // mismo cuerpo que el 404 normal de Vercel
  expect((await anon.get('/api/fb/ping')).status()).toBe(401);
  expect((await anon.get('/robots.txt')).status()).toBe(404);

  const me = await pwRequest.newContext({ baseURL: URL_, extraHTTPHeaders: headers });
  const enter = await me.get(`/f/${TOKEN}`, { maxRedirects: 0 });
  expect(enter.status()).toBe(302);
  expect(enter.headers()['location']).toBe('/f/');
  expect(enter.headers()['set-cookie']).toMatch(/fb_s=.+HttpOnly; Secure; SameSite=Lax/);
  const shell = await me.get('/f/');
  expect(shell.status()).toBe(200);
  expect(await shell.text()).toContain('noindex');
  const man = await (await me.get('/f/manifest.webmanifest')).json();
  expect(man.start_url).toMatch(/^\/f\/l\//);
  expect(JSON.stringify(man)).not.toContain(TOKEN!);
  expect((await me.get('/f/sw.js')).status()).toBe(200);
  expect((await me.get('/api/fb/ping')).status()).toBe(200);
  if (process.env.FB_PREVIEW_WRITE === '1') {
    const id = crypto.randomUUID();
    const row = { id, created_at: new Date().toISOString(), tipo: 'hecho', texto: '[e2e preview] entrada ficticia de prueba', transcripcion: null, chips: [], zone_key: null, equipment_key: null, run_id: null, auto: false, client_day: new Date().toISOString().slice(0, 10), by_name: 'e2e', device_name: 'e2e' };
    for (let i = 0; i < 2; i++) {
      const r = await me.post('/api/fb/sync', { data: { items: [{ t: 'entries', row }] } });
      expect(r.status()).toBe(200);
      expect((await r.json()).accepted).toEqual([id]);
    }
  }
});
