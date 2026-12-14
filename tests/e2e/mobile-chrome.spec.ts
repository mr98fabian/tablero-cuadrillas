/**
 * E2E teléfono (390×844): opciones que se ocultan al panear + botón flotante + ficha a pantalla completa.
 * Supabase 100% MOCKEADO (mock.supabase.co; toda petición no prevista se aborta). Datos ficticios.
 * Evidencia: EVIDENCE_DIR=~/carpeta npx playwright test mobile-chrome
 */
import { mkdirSync } from 'node:fs';
import { test, expect, type Page } from 'playwright/test';

const EVIDENCE = process.env.EVIDENCE_DIR ?? 'test-results/mobile-chrome';
mkdirSync(EVIDENCE, { recursive: true });

type Row = Record<string, unknown>;
const row = (id: string, name: string, role: string, parent: string | null, building = 'A', extra: Row = {}): Row => ({
  id, name, nickname: null, role, title: null, parent_id: parent, building, phone: null, certs: [],
  circuits_assigned: null, circuits_done: null, vacant: false, ...extra,
});

/** Organigrama ficticio mediano: 2 supers, 2 GF, 6 foremen con 4 personas c/u. */
function samplePeople(withPhones: boolean): Row[] {
  const out: Row[] = [row('h1', 'Jefatura Demo', 'jefatura', null, '', { title: 'Project Manager' })];
  const first = ['Ana', 'Luis', 'Marta', 'Pablo', 'Sofía', 'Diego', 'Elena', 'Raúl', 'Inés', 'Tomás', 'Lucía', 'Hugo'];
  const last = ['Ríos', 'Soto', 'Vega', 'Mora', 'Paz', 'Luna', 'Cruz', 'Gil'];
  let k = 0;
  const nm = () => `${first[k % first.length]} ${last[(k++ * 3) % last.length]}`;
  for (let s = 1; s <= 2; s++) {
    out.push(row(`s${s}`, `Super ${nm()}`, 'super', 'h1', ''));
    const gf = `g${s}`;
    out.push(row(gf, nm(), 'gf', `s${s}`, s === 1 ? 'A' : 'B'));
    for (let f = 1; f <= 3; f++) {
      const fid = `f${s}${f}`;
      out.push(row(fid, nm(), 'foreman', gf, s === 1 ? 'A' : 'B', {
        circuits_assigned: 20, circuits_done: 5 * f, certs: [{ type: 'CPR', expires: '2027-06-01' }],
        ...(withPhones ? { phone: '555-0100' } : {}),
      }));
      for (let j = 1; j <= 4; j++) {
        out.push(row(`${fid}-${j}`, nm(), j === 4 ? 'apprentice' : 'journeyman', fid, s === 1 ? 'A' : 'B', {
          certs: [{ type: 'OSHA 10', expires: '2027-01-15' }], ...(withPhones ? { phone: '555-0101' } : {}),
        }));
      }
    }
  }
  return out;
}

const USER = {
  id: '00000000-0000-0000-0000-0000000000a1', email: 'demo@test.com', role: 'authenticated', aud: 'authenticated',
  app_metadata: { provider: 'email' }, user_metadata: {}, created_at: '2026-01-01T00:00:00Z',
};
const SESSION = { access_token: 'mock', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'mock', user: USER };
const PROFILE = { user_id: USER.id, nombre: 'Admin Demo', rol: 'admin', activo: true, created_at: '2026-01-01T00:00:00Z' };

/** Admin con datos ficticios. Cualquier escritura (save_people, etc.) se aborta: nada sale de la prueba. */
async function mockAdmin(page: Page) {
  await page.route('https://mock.supabase.co/**', (r) => r.abort());
  await page.route('**/auth/v1/token*', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(SESSION) }));
  await page.route('**/auth/v1/user*', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(USER) }));
  await page.route('**/rest/v1/profiles*', (r) => {
    const single = (r.request().headers()['accept'] ?? '').includes('vnd.pgrst.object');
    return r.fulfill({ status: 200, contentType: single ? 'application/vnd.pgrst.object+json' : 'application/json', body: JSON.stringify(single ? PROFILE : [PROFILE]) });
  });
  await page.route('**/rest/v1/rpc/get_people_admin*', (r) =>
    r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ people: samplePeople(true), version: 1 }) }));
  await page.route('**/rest/v1/data_version*', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ version: 1 }) }));
  await page.addInitScript(`localStorage.setItem('sb-mock-auth-token', ${JSON.stringify(JSON.stringify(SESSION))});`);
}

/** Paneo con el dedo (touch real vía CDP) sobre el lienzo del árbol. */
async function swipe(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, steps = 8) {
  const cdp = await page.context().newCDPSession(page);
  const pt = (x: number, y: number) => [{ x, y, id: 1 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pt(from.x, from.y) });
  for (let i = 1; i <= steps; i++) {
    const x = from.x + ((to.x - from.x) * i) / steps;
    const y = from.y + ((to.y - from.y) * i) / steps;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pt(x, y) });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

const paneSpot = async (page: Page) => {
  const box = (await page.locator('.react-flow__pane').boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height * 0.75 };
};

test.describe('Teléfono: opciones ocultas al desplazar', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });

  test('admin: panear oculta, botón flotante muestra; ficha a pantalla completa', async ({ page }) => {
    await mockAdmin(page);
    await page.goto('/');
    await page.waitForSelector('.card-text', { timeout: 10000 });
    await page.waitForTimeout(900);
    await expect(page.locator('.bottom-bar')).toBeVisible();
    await expect(page.locator('.chrome-fab')).toHaveCount(0);
    await page.screenshot({ path: `${EVIDENCE}/a-opciones-visibles.png` });

    // Un toque/temblor (bajo el umbral) NO oculta.
    const p0 = await paneSpot(page);
    await swipe(page, p0, { x: p0.x + 6, y: p0.y - 6 }, 2);
    await page.waitForTimeout(400);
    await expect(page.locator('.app')).not.toHaveClass(/chrome-hidden/);

    // Paneo real: se ocultan y aparece el botón flotante con el estado de guardado.
    await swipe(page, p0, { x: p0.x - 60, y: p0.y - 220 });
    await expect(page.locator('.app')).toHaveClass(/chrome-hidden/);
    const fab = page.locator('.chrome-fab');
    await expect(fab).toBeVisible();
    await expect(fab).toContainText('Opciones');
    await expect(fab).toContainText('Guardado');
    const fb = (await fab.boundingBox())!;
    expect(fb.height).toBeGreaterThanOrEqual(48);
    expect(fb.y + fb.height).toBeLessThanOrEqual(844);
    await page.waitForTimeout(400); // fin de la transición
    // Las envolturas plegadas no ocupan alto: el tablero gana toda la pantalla.
    for (const f of await page.locator('.chrome-fold.folded').all()) expect((await f.boundingBox())?.height ?? 0).toBeLessThan(1);
    expect((await page.locator('main.stage').boundingBox())!.height).toBeGreaterThan(800);
    await page.screenshot({ path: `${EVIDENCE}/b-opciones-ocultas-boton.png` });

    // El botón las devuelve.
    await fab.click();
    await expect(page.locator('.app')).not.toHaveClass(/chrome-hidden/);
    await expect(page.locator('.bottom-bar')).toBeVisible();
    await expect(fab).toHaveCount(0);

    // Ficha de persona: pantalla completa, «Cerrar» y «Listo» dentro de la pantalla.
    await page.locator('.card-text', { hasText: 'Super' }).first().click();
    const panel = page.locator('aside.panel');
    await expect(panel).toBeVisible();
    await page.waitForTimeout(500);
    const pb = (await panel.boundingBox())!;
    expect(pb.y).toBeLessThanOrEqual(1);
    expect(pb.height).toBeGreaterThanOrEqual(843);
    expect(pb.width).toBeGreaterThanOrEqual(389);
    const done = panel.locator('.panel-foot .btn');
    await expect(done).toContainText('Listo');
    const db = (await done.boundingBox())!;
    expect(db.y + db.height).toBeLessThanOrEqual(844);
    await expect(panel.locator('.panel-top .btn')).toBeInViewport();
    await page.screenshot({ path: `${EVIDENCE}/c-ficha-pantalla-completa.png` });
    // Con la ficha abierta, panear no aplica y el botón flotante no aparece.
    await expect(fab).toHaveCount(0);
    await done.click();
    await expect(panel).toHaveCount(0);

    // Formulario Agregar persona también a pantalla completa.
    await page.locator('.bottom-bar .btn', { hasText: 'Agregar' }).click();
    const sheet = page.locator('.sheet.full');
    await expect(sheet).toBeVisible();
    await page.waitForTimeout(400);
    const sb = (await sheet.boundingBox())!;
    expect(sb.height).toBeGreaterThanOrEqual(843);
    await expect(sheet.locator('.sheet-foot .btn')).toBeInViewport();
    await page.screenshot({ path: `${EVIDENCE}/d-agregar-pantalla-completa.png` });
  });

  test('ficha de persona: «Listo» queda sobre el teclado (visual viewport reducido)', async ({ page }) => {
    await mockAdmin(page);
    await page.goto('/');
    await page.waitForSelector('.card-text', { timeout: 10000 });
    await page.locator('.card-text', { hasText: 'Super' }).first().click();
    await expect(page.locator('aside.panel')).toBeVisible();
    // Simula teclado abierto: el área visible baja a 480px (lo que publica useVisualViewportVars).
    await page.evaluate(() => document.documentElement.style.setProperty('--vvh', '480px'));
    await page.waitForTimeout(300);
    const db = (await page.locator('.panel-foot .btn').boundingBox())!;
    expect(db.y + db.height).toBeLessThanOrEqual(480);
  });

  test('observador público: también oculta/muestra, sin estado de guardado ni teléfonos', async ({ page }) => {
    await page.route('https://mock.supabase.co/**', (r) => r.abort());
    await page.route('**/rest/v1/rpc/get_people_public*', (r) =>
      r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(samplePeople(false)) }));
    await page.goto('/');
    await page.click('button:has-text("Entrar como observador")');
    await page.waitForSelector('.card-text', { timeout: 10000 });
    await page.waitForTimeout(700);
    const p0 = await paneSpot(page);
    await swipe(page, p0, { x: p0.x - 40, y: p0.y - 200 });
    const fab = page.locator('.chrome-fab');
    await expect(fab).toBeVisible();
    await expect(fab).not.toContainText('Guardado');
    await fab.click();
    await expect(page.locator('.bottom-bar')).toBeVisible();
    await page.locator('.card-text', { hasText: 'Super' }).first().click();
    await expect(page.locator('aside.panel')).toBeVisible();
    await expect(page.locator('.panel-foot .btn')).toContainText('Cerrar');
    expect(await page.locator('a[href^="tel:"]').count()).toBe(0);
    expect(await page.locator('button:has-text("Agregar")').count()).toBe(0);
  });
});

test.describe('Teléfono: lista', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  test('bajar por la lista oculta; arriba del todo no; el botón las devuelve', async ({ page }) => {
    await mockAdmin(page);
    await page.goto('/');
    await page.waitForSelector('.card-text', { timeout: 10000 });
    await page.locator('.seg button', { hasText: 'Lista' }).click();
    const list = page.locator('.listview');
    await expect(list).toBeVisible();
    await list.evaluate((el) => { el.scrollTop = 10; });
    await page.waitForTimeout(200);
    await expect(page.locator('.app')).not.toHaveClass(/chrome-hidden/);
    await list.evaluate((el) => { el.scrollTop = 400; });
    await expect(page.locator('.app')).toHaveClass(/chrome-hidden/);
    await page.locator('.chrome-fab').click();
    await expect(page.locator('.bottom-bar')).toBeVisible();
  });
});

test.describe('PC: nada cambia', () => {
  test.use({ viewport: { width: 1280, height: 800 } });
  test('arrastrar el árbol no oculta nada ni hay botón flotante', async ({ page }) => {
    await mockAdmin(page);
    await page.goto('/');
    await page.waitForSelector('.card-text', { timeout: 10000 });
    const box = (await page.locator('.react-flow__pane').boundingBox())!;
    await page.mouse.move(box.x + 200, box.y + box.height - 60);
    await page.mouse.down();
    await page.mouse.move(box.x + 400, box.y + box.height - 300, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    await expect(page.locator('.app')).not.toHaveClass(/chrome-hidden/);
    await expect(page.locator('.chrome-fab')).toHaveCount(0);
    await expect(page.locator('.header')).toBeVisible();
    await page.locator('.card-text', { hasText: 'Super' }).first().click();
    await expect(page.locator('.panel-foot')).toBeHidden();
  });
});
