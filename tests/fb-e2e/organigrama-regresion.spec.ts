/**
 * Regresión del organigrama tras la excepción de vite.config.ts (denylist + globIgnores):
 * el organigrama sigue abriendo y funcionando OFFLINE igual que antes, y su SW ya NO se come /f/.
 * Supabase se bloquea (sin red real a terceros). Se corre igual contra la línea base de origin/main:
 *   ORG_BASELINE_DIST=/ruta/dist-main npx playwright test -c playwright.fb.config.ts organigrama
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { test, expect, type Page } from 'playwright/test';

const EVIDENCE = process.env.EVIDENCE_DIR ?? 'test-results/fb-e2e';
const BASELINE = !!process.env.ORG_BASELINE_DIST;
const TAG = BASELINE ? 'linea-base-main' : 'rama';
mkdirSync(EVIDENCE, { recursive: true });

async function bloquearSupabase(p: Page) {
  await p.route(/supabase\.(co|in)/, (r) => r.abort());
}
const precache = (p: Page) => p.evaluate(async () => {
  const urls: string[] = [];
  for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) urls.push(new URL(r.url).pathname);
  return urls.sort();
});
const raiz = (p: Page) => p.evaluate(() => ({ hijos: document.getElementById('root')?.childElementCount ?? 0, titulo: document.title, texto: (document.body.innerText || '').slice(0, 80) }));

test('organigrama: abre y funciona offline igual que antes', async ({ browser }) => {
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  await bloquearSupabase(p);
  const errores: string[] = [];
  p.on('pageerror', (e) => errores.push(e.message));
  await p.goto('/');
  await p.evaluate(async () => { await navigator.serviceWorker.ready; });
  await p.reload();
  await expect.poll(() => p.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  const online = await raiz(p);
  const pc = await precache(p);
  expect(online.hijos).toBeGreaterThan(0);
  expect(pc.some((u) => u.startsWith('/f/'))).toBe(false); // nada de la bitácora en el precache público

  await ctx.setOffline(true);
  const out: Record<string, unknown> = { online, precache_entradas: pc.length };
  for (const ruta of ['/', '/?rama=demo', '/alguna/ruta-profunda']) {
    const r = await p.goto(ruta);
    expect(r?.ok(), ruta).toBe(true); // lo sirve el SW desde caché
    await expect.poll(() => raiz(p).then((x) => x.hijos)).toBeGreaterThan(0);
    out[`offline ${ruta}`] = await raiz(p);
  }
  await p.screenshot({ path: `${EVIDENCE}/regresion-organigrama-offline-${TAG}.png` });
  expect((out['offline /'] as { titulo: string }).titulo).toBe(online.titulo);
  expect(errores.filter((e) => !/fetch|network|Failed to/i.test(e))).toEqual([]);
  writeFileSync(`${EVIDENCE}/regresion-organigrama-${TAG}.json`, JSON.stringify(out, null, 2));
  await ctx.close();
});

test('con el SW del organigrama activo, /f/<token> llega al servidor (no al shell del organigrama)', async ({ browser, request }) => {
  test.skip(BASELINE, 'En la línea base el SW intercepta /f/ (C2): es justo lo que arregla la excepción.');
  const token = randomBytes(32).toString('base64url'); // token propio (otro test pudo haber rotado)
  expect((await request.post('/__admin/rotate', { data: token })).ok()).toBe(true);
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  await bloquearSupabase(p);
  await p.goto('/');
  await p.evaluate(async () => { await navigator.serviceWorker.ready; });
  await p.reload();
  await expect.poll(() => p.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await p.goto(`/f/${token}`);
  expect(new URL(p.url()).pathname).toBe('/f/');
  await expect(p.getByRole('navigation', { name: 'Navegación' })).toBeVisible(); // es la bitácora
  // Y sin red, /f/<algo> NO lo contesta el SW del organigrama con su index.html.
  const p2 = await ctx.newPage();
  await ctx.setOffline(true);
  const r = await p2.goto('/f/cualquier-cosa-aaaaaaaaaaaaaaaaaaaa').catch(() => null);
  expect(r === null || !(await p2.content()).includes('Tablero de Cuadrillas')).toBe(true);
  await ctx.close();
});

test('baseline C2 (documental): en la línea base el SW SÍ se come /f/', async ({ browser }) => {
  test.skip(!BASELINE, 'Solo contra la línea base de main.');
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  await bloquearSupabase(p);
  await p.goto('/');
  await p.evaluate(async () => { await navigator.serviceWorker.ready; });
  await p.reload();
  await expect.poll(() => p.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await p.goto(`/f/${process.env.FB_E2E_TOKEN}`);
  writeFileSync(`${EVIDENCE}/regresion-C2-linea-base.json`, JSON.stringify({ url_final: new URL(p.url()).pathname.replace(process.env.FB_E2E_TOKEN!, "<token-e2e>"), titulo: await p.title() }, null, 2));
  expect(await p.title()).toContain('Tablero de Cuadrillas'); // sirvió el organigrama, la puerta nunca se ejecutó
  await ctx.close();
});
