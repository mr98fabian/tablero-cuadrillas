/**
 * Aceptación V1 en Chromium móvil (Android emulado, 390×844, táctil):
 * puerta → instalar shell (SW) → MODO AVIÓN real → plano + secuencia estricta + 5 tipos de entrada + cierre
 * de turno → red de vuelta → 100% sincronizado sin duplicados (conteo local vs servidor) → segundo dispositivo
 * → rotación del link (C10). Datos ficticios. Evidencia (capturas + conteos JSON) en EVIDENCE_DIR.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { test, expect, type Page, type BrowserContext, type APIRequestContext } from 'playwright/test';

const TOKEN = process.env.FB_E2E_TOKEN!;
const EVIDENCE = process.env.EVIDENCE_DIR ?? 'test-results/fb-e2e';
mkdirSync(EVIDENCE, { recursive: true });
const log: Record<string, unknown> = {};
const shot = (p: Page, name: string) => p.screenshot({ path: `${EVIDENCE}/${name}.png`, fullPage: false });

async function idbCounts(p: Page) {
  return p.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((res, rej) => { const r = indexedDB.open('fb-bitacora'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const out: Record<string, number> = {};
    for (const s of ['runs', 'marks', 'entries', 'events', 'media', 'summaries', 'blobs']) {
      out[s] = await new Promise<number>((res) => { const r = db.transaction(s).objectStore(s).count(); r.onsuccess = () => res(r.result); });
    }
    const ob = await new Promise<{ state: string }[]>((res) => { const r = db.transaction('outbox').objectStore('outbox').getAll(); r.onsuccess = () => res(r.result as { state: string }[]); });
    out.outbox_pendientes = ob.filter((x) => x.state === 'pending').length;
    out.outbox_rechazados = ob.filter((x) => x.state === 'rejected').length;
    db.close();
    return out;
  });
}
const serverCounts = async (r: APIRequestContext) => (await r.get('/__admin/counts')).json() as Promise<Record<string, number>>;
const pick = (c: Record<string, number>) => ({ runs: c.runs, marks: c.marks, entries: c.entries, events: c.events, media: c.media, summaries: c.summaries });

async function entrar(p: Page) {
  const resp = await p.goto(`/f/${TOKEN}`);
  expect(resp!.status()).toBe(200);
  expect(new URL(p.url()).pathname).toBe('/f/'); // el token salió de la barra de direcciones
  await expect(p.getByRole('navigation', { name: 'Navegación' })).toBeVisible();
}
async function swListo(p: Page) {
  await p.evaluate(async () => { await navigator.serviceWorker.ready; });
  await p.reload();
  await expect.poll(() => p.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
}
async function registrar(p: Page, tipo: RegExp, texto: string, opts: { chip?: string } = {}) {
  await p.getByTestId('registrar').tap();
  await p.getByRole('button', { name: tipo }).first().tap();
  if (opts.chip) await p.getByRole('button', { name: opts.chip, exact: true }).tap();
  await p.locator('textarea').fill(texto);
  await p.getByRole('button', { name: 'Guardar', exact: true }).tap();
  await expect(p.getByRole('dialog')).toHaveCount(0);
}
/** Arrastra el plano con UN dedo (touch real por CDP). */
async function arrastrar(p: Page, dy: number) {
  const cdp = await p.context().newCDPSession(p);
  const b = (await p.locator('.fb-plano').boundingBox())!;
  const x = b.x + b.width / 2; const y0 = b.y + b.height / 2;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: y0, id: 1 }] });
  for (let i = 1; i <= 6; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y0 + (dy * i) / 6, id: 1 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}
/** Desplaza el plano hasta que el equipo quede entero a la vista y lo toca. */
async function abrirEquipo(p: Page, key: string) {
  await p.getByRole('button', { name: /Plano/ }).tap();
  const plano = p.locator('.fb-plano');
  const rect = p.locator(`[data-eq="${key}"] rect`);
  for (let i = 0; i < 8; i++) {
    const pb = (await plano.boundingBox())!; const rb = (await rect.boundingBox())!;
    if (rb.y >= pb.y && rb.y + rb.height <= pb.y + pb.height) break;
    const dy = rb.y < pb.y ? Math.min(300, pb.y - rb.y + 30) : -Math.min(300, rb.y + rb.height - (pb.y + pb.height) + 30);
    await arrastrar(p, dy);
  }
  await rect.tap();
  await expect(p.getByRole('dialog')).toBeVisible();
}
const cerrarHoja = (p: Page) => p.getByRole('button', { name: 'Cerrar', exact: true }).tap();

test.describe.configure({ mode: 'serial' });

test('puerta /f/: 404 idénticos, noindex, cookie y nada del token en el HTML', async ({ request }) => {
  const bodies = await Promise.all(['/f/', '/f', `/f/${randomBytes(32).toString('base64url')}`, '/f/no/existe'].map(async (u) => {
    const r = await request.get(u, { maxRedirects: 0 });
    expect(r.status(), u).toBe(404);
    expect(r.headers()['content-type']).toBe('text/plain; charset=utf-8');
    expect(r.headers()['x-robots-tag']).toBe('noindex, nofollow');
    return (await r.text()).replace(/local::\d+/, 'ID');
  }));
  expect(new Set(bodies).size).toBe(1);
  const ok = await request.get(`/f/${TOKEN}`, { maxRedirects: 0 });
  expect(ok.status()).toBe(302);
  expect(ok.headers()['set-cookie']).toMatch(/HttpOnly; Secure; SameSite=Lax/);
  const shell = await request.get('/f/');
  expect(shell.status()).toBe(200);
  const html = await shell.text();
  expect(html).toContain('<meta name="robots" content="noindex, nofollow"');
  expect(html).not.toContain(TOKEN);
  expect(shell.headers()['x-robots-tag']).toBe('noindex, nofollow');
  const robots = await request.get('/robots.txt');
  expect(robots.status()).toBe(404); // no existe y no se crea: nada anuncia /f/
});

test('ciclo completo en modo avión → sync sin duplicados → 2.º dispositivo → rotación', async ({ browser, request }) => {
  const ctx: BrowserContext = await browser.newContext();
  const p = await ctx.newPage();
  const errores: string[] = [];
  p.on('pageerror', (e) => errores.push(e.message));
  await entrar(p);
  await swListo(p);
  await p.getByRole('button', { name: 'Ajustes' }).first().tap();
  await p.getByLabel('Mi nombre').fill('Foreman Demo');
  await p.getByLabel('Nombre del teléfono').fill('Galaxy demo');
  await p.getByRole('button', { name: 'Guardar', exact: true }).tap();
  await expect(p.getByTestId('persist')).not.toHaveText('');
  log.persist = await p.getByTestId('persist').textContent();

  // ── MODO AVIÓN: red cortada de verdad + reabrir la app desde el SW ──
  await ctx.setOffline(true);
  await p.reload();
  await expect(p.getByRole('navigation', { name: 'Navegación' })).toBeVisible();
  await expect(p.getByTestId('conexion')).toContainText('Sin señal');
  await expect(p.getByTestId('no-instalada')).toBeVisible(); // en pestaña (no instalada) se avisa

  // ── Plano: áreas tocables ≥ 56 px al zoom inicial en 390×844 ──
  await p.getByRole('button', { name: /Plano/ }).tap();
  const sizes = await p.locator('[data-eq] rect.fb-hit').evaluateAll((rs) => rs.map((r) => { const b = r.getBoundingClientRect(); return { w: Math.round(b.width), h: Math.round(b.height) }; }));
  expect(sizes.length).toBe(16);
  for (const s of sizes) { expect(s.w).toBeGreaterThanOrEqual(56); expect(s.h).toBeGreaterThanOrEqual(56); }
  log.tamanos_min_px = { w: Math.min(...sizes.map((s) => s.w)), h: Math.min(...sizes.map((s) => s.h)) };
  const botones = await p.locator('.fb-bottom button').evaluateAll((bs) => bs.map((b) => Math.round(b.getBoundingClientRect().height)));
  expect(Math.min(...botones)).toBeGreaterThanOrEqual(56);
  log.botones_inferiores_min_px = Math.min(...botones);

  // Pan y pinch táctiles reales (CDP Input.dispatchTouchEvent).
  const cdp = await ctx.newCDPSession(p);
  const box = (await p.locator('.fb-plano').boundingBox())!;
  const before = await p.locator('.fb-plano svg > g').getAttribute('transform');
  const cx = box.x + box.width / 2; const cy = box.y + box.height / 2;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx - 40, y: cy, id: 1 }, { x: cx + 40, y: cy, id: 2 }] });
  for (let i = 1; i <= 5; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx - 40 - i * 20, y: cy, id: 1 }, { x: cx + 40 + i * 20, y: cy, id: 2 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const zoomed = await p.locator('.fb-plano svg > g').getAttribute('transform');
  expect(zoomed).not.toBe(before);
  const k = Number(/scale\(([\d.]+)\)/.exec(zoomed!)![1]) / Number(/scale\(([\d.]+)\)/.exec(before!)![1]);
  expect(k).toBeGreaterThan(1.5);
  log.pinch_zoom_factor = Number(k.toFixed(2));
  await p.getByRole('button', { name: 'Ver todo' }).tap();
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx, y: cy + 150, id: 1 }] });
  for (let i = 1; i <= 6; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx, y: cy + 150 - i * 40, id: 1 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const panned = await p.locator('.fb-plano svg > g').getAttribute('transform');
  expect(panned).not.toBe(before); // el arrastre movió el plano
  log.pan_transform = panned;
  await expect(p.getByRole('dialog')).toHaveCount(0); // arrastrar NO abre paneles

  // ── Secuencia completa de PDU-1 en orden forzado ──
  await abrirEquipo(p, 'pdu-1');
  await p.getByRole('button', { name: /Empezar secuencia/ }).tap();
  await expect(p.getByTestId('hecho-3')).toBeDisabled(); // no se puede marcar el 3 sin el 2
  await expect(p.getByTestId('hecho-3')).toContainText('Primero el paso 1');
  await p.getByTestId('hecho-1').tap();
  await expect(p.getByTestId('hecho-3')).toBeDisabled();
  await p.getByTestId('hecho-3').tap({ force: true }).catch(() => undefined); // intento a la fuerza: no cuenta
  await expect(p.getByText('Paso 1 de 10')).toBeVisible();
  for (let o = 2; o <= 10; o++) {
    await expect(p.getByTestId(`hecho-${o}`)).toBeEnabled();
    await p.getByTestId(`hecho-${o}`).tap(); // marcar = 1 toque
    if (o < 10) await expect(p.getByText(`Paso ${o} de 10`)).toBeVisible();
  }
  // PDU-1 tiene DOS vías (secuencia + frente 2D): con la secuencia sola sigue «En proceso»; listo = ambas completas.
  await expect(p.getByTestId('estado-equipo')).toContainText('En proceso');
  await p.getByTestId('frente-empezar').tap();
  for (const c of ['IN', 'XFMR', 'BRK-P', 'MAIN-A', 'A-1', 'A-2', 'A-3', 'MAIN-B', 'B-1', 'B-2', 'B-3']) await p.getByTestId(`frente-item-${c}`).tap();
  await expect(p.getByTestId('frente-subtotales')).toContainText('Alimentación 3/3 · Paneles A/B 8/8');
  await expect(p.getByTestId('estado-equipo')).toContainText('Listo');
  await shot(p, '01-pdu1-secuencia-completa');
  await cerrarHoja(p);

  // UPS-A a mitad (amarillo), CDU-2 con problema (rojo), SWGR-B sin tocar (gris)
  await abrirEquipo(p, 'ups-a');
  await p.getByRole('button', { name: /Empezar secuencia/ }).tap();
  await p.getByTestId('hecho-1').tap();
  await p.getByTestId('hecho-2').tap();
  await cerrarHoja(p);
  await abrirEquipo(p, 'cdu-2');
  await p.getByRole('button', { name: /Registrar en CDU-2/ }).tap();
  await p.getByRole('button', { name: /Problema/ }).first().tap();
  await p.getByRole('button', { name: 'Falta material', exact: true }).tap();
  await p.locator('textarea').fill('Falta tornillería para la conexión rápida (ficticio)');
  await p.getByRole('button', { name: 'Guardar', exact: true }).tap();

  // ── «Hecho» cronometrado: toques y segundos ──
  const t0 = Date.now();
  let toques = 0;
  await p.getByTestId('registrar').tap(); toques++;
  await p.getByRole('button', { name: /✅ Hecho/ }).tap(); toques++;
  await p.locator('textarea').fill('Peinado de cable en galería listo (ficticio)');
  await p.getByRole('button', { name: 'Guardar', exact: true }).tap(); toques++;
  await expect(p.getByRole('status')).toContainText('Guardado');
  log.hecho_toques = toques;
  log.hecho_ms_automatizado = Date.now() - t0;
  expect(toques).toBeLessThanOrEqual(5);

  await registrar(p, /💡 Idea/, 'Kit de tornillería por CDU en carrito (ficticio)');
  // Foto (JPEG grande generado; se comprime a ≤1600 px en el cliente)
  const jpg = Buffer.from((await p.evaluate(() => { const c = document.createElement('canvas'); c.width = 3000; c.height = 2000; const g = c.getContext('2d')!; g.fillStyle = '#2fbf71'; g.fillRect(0, 0, 3000, 2000); g.fillStyle = '#000'; g.font = '200px sans-serif'; g.fillText('F-301 ficticio', 200, 1000); return c.toDataURL('image/jpeg', 0.95); })).split(',')[1]!, 'base64');
  await p.getByTestId('registrar').tap();
  await p.getByRole('button', { name: /📷 Foto/ }).tap();
  await p.getByTestId('foto-input').setInputFiles({ name: 'foto.jpg', mimeType: 'image/jpeg', buffer: jpg });
  await expect(p.getByAltText('Vista previa de la foto')).toBeVisible();
  await p.locator('textarea').fill('Foto del PDU-1 energizado (ficticio)');
  await p.getByRole('button', { name: 'Guardar', exact: true }).tap();
  // Voz (micrófono falso de Chromium)
  await p.getByTestId('registrar').tap();
  await p.getByRole('button', { name: /🎤 Voz/ }).tap();
  await p.getByRole('button', { name: /Grabar/ }).tap();
  await p.waitForTimeout(2200);
  await p.getByRole('button', { name: /Parar/ }).tap();
  await expect(p.locator('audio')).toBeVisible();
  await p.getByRole('button', { name: 'Guardar', exact: true }).tap();
  await expect(p.getByRole('dialog')).toHaveCount(0);

  // Más entradas para un día de prueba de ≥10 mixtas
  await registrar(p, /✅ Hecho/, 'Limpieza del cuarto UPS (ficticio)');
  await registrar(p, /⚠️ Problema/, 'Puerta de la galería no cierra (ficticio)', { chip: 'NO TOCAR' });
  await registrar(p, /💡 Idea/, 'Checklist impreso en cada puerta (ficticio)');
  await registrar(p, /✅ Hecho/, 'Termografía de SWGR-A sin hallazgos (ficticio)');

  // ── Plano con los 4 colores + indicador azul ──
  await p.getByRole('button', { name: /Plano/ }).tap();
  const color = (k: string) => p.locator(`[data-eq="${k}"]`).getAttribute('data-color');
  expect(await color('pdu-1')).toBe('verde');
  expect(await color('ups-a')).toBe('amarillo');
  expect(await color('cdu-2')).toBe('rojo');
  expect(await color('swgr-b')).toBe('gris');
  expect(await p.locator('[data-eq="pdu-1"]').getAttribute('data-novedad')).toBe('1'); // azul sobre verde
  expect(await p.locator('[data-eq="cdu-2"]').getAttribute('data-novedad')).toBe('1'); // azul sobre rojo
  await expect(p.locator('[data-eq="pdu-1"] .fb-novedad')).toBeVisible();
  await p.getByRole('button', { name: /Bitácora/ }).last().tap();
  await p.getByRole('button', { name: /Plano/ }).tap(); // vuelve a montar el plano: vista inicial (arriba)
  await expect(p.getByRole('status')).toHaveCount(0, { timeout: 6000 });
  await shot(p, '02-plano-4-colores-y-azul');
  await arrastrar(p, -520);
  await shot(p, '03-plano-sala-de-datos');

  // ── El rojo se apaga con «problema resuelto» ──
  await abrirEquipo(p, 'cdu-2');
  await p.getByRole('button', { name: '✅ Problema resuelto' }).first().tap();
  await expect(p.getByTestId('estado-equipo')).toContainText('Sin empezar');
  await cerrarHoja(p);
  expect(await color('cdu-2')).toBe('gris');

  // ── Cierre de turno: el resumen contiene el 100% de hechos, problemas e ideas ──
  await p.getByRole('button', { name: /Bitácora/ }).last().tap();
  await p.getByTestId('cerrar-turno').tap();
  await expect(p.getByTestId('resumen')).toBeVisible();
  await expect(p.getByRole('status')).toHaveCount(0, { timeout: 6000 });
  await shot(p, '04-resumen-cierre-turno');
  const refs = new Set(await p.locator('[data-testid="resumen"] [data-ref]').evaluateAll((els) => els.map((e) => e.getAttribute('data-ref'))));
  const hoy = await p.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((res) => { const r = indexedDB.open('fb-bitacora'); r.onsuccess = () => res(r.result); });
    const all = await new Promise<{ id: string; tipo: string; client_day: string }[]>((res) => { const r = db.transaction('entries').objectStore('entries').getAll(); r.onsuccess = () => res(r.result); });
    db.close();
    return all;
  });
  expect(hoy.length).toBeGreaterThanOrEqual(10);
  const faltan = hoy.filter((e) => ['hecho', 'problema', 'idea'].includes(e.tipo) && !refs.has(e.id));
  expect(faltan).toEqual([]);
  log.resumen = { entradas_del_dia: hoy.length, por_tipo: hoy.reduce<Record<string, number>>((a, e) => ({ ...a, [e.tipo]: (a[e.tipo] ?? 0) + 1 }), {}), lineas_enlazadas: refs.size, faltantes: faltan.length };
  await p.getByTestId('copiar-resumen').tap();
  await expect(p.getByTestId('copiar-resumen')).toContainText('Copiado');
  const copiado = await p.evaluate(() => navigator.clipboard.readText());
  expect(copiado).toContain('LO QUE SE HIZO');
  writeFileSync(`${EVIDENCE}/resumen-copiado.txt`, copiado);
  // Una línea del resumen lleva a su entrada cruda en Historial
  await p.locator('[data-testid="resumen"] [data-ref]').first().tap();
  await expect(p.locator('.fb-hl')).toBeVisible();
  await cerrarHoja(p);

  // ── Conteos ANTES de la red ──
  const localOff = await idbCounts(p);
  const serverOff = await serverCounts(request);
  log.offline = { local: localOff, servidor: pick(serverOff) };
  expect(Object.values(pick(serverOff)).every((n) => n === 0)).toBe(true);
  expect(localOff.outbox_pendientes).toBe(localOff.runs + localOff.marks + localOff.entries + localOff.events + localOff.media + localOff.summaries);
  await expect(p.getByTestId('contador-pendientes')).toContainText(String(localOff.outbox_pendientes));

  // ── Vuelve la red (WiFi del sitio) ──
  await ctx.setOffline(false);
  await expect(p.getByTestId('contador-pendientes')).toHaveCount(0, { timeout: 45_000 });
  await expect(p.getByTestId('conexion')).toContainText('En línea');
  const localOn = await idbCounts(p);
  const serverOn = await serverCounts(request);
  log.online = { local: localOn, servidor: serverOn };
  expect(pick(serverOn)).toEqual(pick(localOn));
  expect(localOn.outbox_pendientes).toBe(0);
  expect(localOn.outbox_rechazados).toBe(0);
  expect(serverOn.duplicados_texto_hora).toBe(0);
  await p.getByRole('button', { name: /Bitácora/ }).last().tap();
  await expect(p.locator('[data-testid="entrada"][data-sync="pending"]')).toHaveCount(0);
  await shot(p, '05-bitacora-todo-sincronizado');
  // Reintento manual: no duplica
  await p.getByRole('button', { name: 'Ajustes' }).first().tap();
  await p.getByRole('button', { name: /Sincronizar ahora/ }).tap();
  await expect(p.getByRole('button', { name: /Sincronizar ahora/ })).toBeEnabled();
  expect(pick(await serverCounts(request))).toEqual(pick(serverOn));

  // ── Segundo dispositivo con el link ──
  const ctx2 = await browser.newContext();
  const p2 = await ctx2.newPage();
  await entrar(p2);
  await p2.getByRole('button', { name: /Bitácora/ }).last().tap();
  await expect(p2.getByTestId('entrada')).toHaveCount(localOn.entries, { timeout: 30_000 });
  const local2 = await idbCounts(p2);
  log.segundo_dispositivo = local2;
  expect(pick(local2)).toEqual(pick(serverOn));
  await p2.getByRole('button', { name: /Ver foto \(del servidor\)/ }).first().tap();
  await expect(p2.locator('img.fb-foto')).toBeVisible();
  await shot(p2, '06-segundo-dispositivo');

  // ── Rotación: token nuevo + session_version+1 + «redeploy» ──
  const NEW = randomBytes(32).toString('base64url');
  const rot = await request.post('/__admin/rotate', { data: NEW });
  expect(rot.ok()).toBe(true);
  expect((await request.get(`/f/${TOKEN}`, { maxRedirects: 0 })).status()).toBe(404); // link viejo
  expect((await p.request.get('/api/fb/ping')).status()).toBe(401); // cookie vieja
  // Dispositivo 1: outbox vacío → bloquea y borra lo local (ya estaba en el servidor)
  await p.reload();
  await expect(p.getByRole('alertdialog', { name: 'Sesión revocada' })).toBeVisible();
  await expect(p.getByText(/se borró la copia local/)).toBeVisible();
  await shot(p, '07-revocada-sin-pendientes');
  // Dispositivo 2: con un pendiente creado sin red → bloquea pero NO borra
  await ctx2.setOffline(true);
  await registrar(p2, /✅ Hecho/, 'Hecho creado justo antes de la rotación (ficticio)');
  await ctx2.setOffline(false);
  await p2.reload();
  await expect(p2.getByRole('alertdialog', { name: 'Sesión revocada' })).toBeVisible();
  await expect(p2.getByText(/NO se borraron/)).toBeVisible();
  const pend2 = await idbCounts(p2);
  expect(pend2.outbox_pendientes).toBe(1);
  await shot(p2, '08-revocada-con-pendientes');
  // Datos del servidor intactos; el link nuevo entra y el pendiente sube
  expect(pick(await serverCounts(request))).toEqual(pick(serverOn));
  await p2.goto(`/f/${NEW}`);
  await expect(p2.getByRole('navigation', { name: 'Navegación' })).toBeVisible();
  await expect.poll(async () => (await serverCounts(request)).entries, { timeout: 30_000 }).toBe(serverOn.entries + 1);
  log.rotacion = { link_viejo: 404, cookie_vieja: 401, d1_borrado_local: true, d2_pendientes_conservados: 1, servidor_tras_rotacion: await serverCounts(request) };

  expect(errores).toEqual([]); // ningún error de JS en toda la corrida
  writeFileSync(`${EVIDENCE}/conteos.json`, JSON.stringify(log, null, 2));
  await ctx.close();
  await ctx2.close();
});
