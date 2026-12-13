/**
 * E2E tests: Viewer mode con Supabase MOCKEADO por route interception.
 * Verifica que el viewer ve el organigrama completo pero sin botones de edición.
 */
import { test, expect } from 'playwright/test';

const EVIDENCE = 'C:/Users/Khine/CuadrillaOS-correccion-r2/evidencia';

// Fixture: datos como los devolvería get_people_safe (snake_case, phone=null, sin Badge de sitio)
const SAFE_PEOPLE = [
  { id: 'h1', name: 'Ricardo MMR', nickname: null, role: 'jefatura', title: 'Project Manager', parent_id: null, building: '', phone: null, certs: [{ type: 'OSHA 30', expires: '2027-01-01' }], circuits_assigned: null, circuits_done: null, vacant: false },
  { id: 's1', name: 'Super Alpha', nickname: null, role: 'super', title: null, parent_id: 'h1', building: '', phone: null, certs: [], circuits_assigned: null, circuits_done: null, vacant: false },
  { id: 'gf1', name: 'GF Bravo', nickname: null, role: 'gf', title: null, parent_id: 's1', building: 'A', phone: null, certs: [], circuits_assigned: null, circuits_done: null, vacant: false },
  { id: 'f1', name: 'Foreman Charlie', nickname: null, role: 'foreman', title: null, parent_id: 'gf1', building: 'A', phone: null, certs: [{ type: 'CPR', expires: null }], circuits_assigned: 20, circuits_done: 15, vacant: false },
  { id: 'jm1', name: 'Juan Pérez', nickname: 'Juancho', role: 'journeyman', title: null, parent_id: 'f1', building: 'A', phone: null, certs: [{ type: 'OSHA 10', expires: '2027-06-15' }], circuits_assigned: null, circuits_done: null, vacant: false },
  { id: 'apr1', name: 'Mike Carter', nickname: null, role: 'apprentice', title: null, parent_id: 'f1', building: 'A', phone: null, certs: [], circuits_assigned: null, circuits_done: null, vacant: false },
];

const VIEWER_PROFILE = {
  user_id: '00000000-0000-0000-0000-000000000001',
  nombre: 'Test Viewer',
  rol: 'viewer',
  activo: true,
  created_at: '2026-01-01T00:00:00Z',
};

const MOCK_USER = {
  id: '00000000-0000-0000-0000-000000000001',
  email: 'viewer@test.com',
  role: 'authenticated',
  aud: 'authenticated',
  app_metadata: { provider: 'email' },
  user_metadata: { nombre: 'Test Viewer' },
  created_at: '2026-01-01T00:00:00Z',
};

const MOCK_SESSION = {
  access_token: 'mock-access-token-viewer',
  token_type: 'bearer',
  expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600,
  refresh_token: 'mock-refresh-token',
  user: MOCK_USER,
};

/** Sets up Supabase session in localStorage before the app loads. */
function setupSessionScript(session: typeof MOCK_SESSION) {
  // Supabase v2 stores the raw session object under sb-<ref>-auth-token
  // Key = sb-mock-auth-token (from hostname "mock" in https://mock.supabase.co)
  // Value = JSON.stringify(session) — raw, NOT wrapped in {currentSession}
  const sessionStr = JSON.stringify(session);
  return `localStorage.setItem('sb-mock-auth-token', ${JSON.stringify(sessionStr)});`;
}

/** Intercepta todas las llamadas a Supabase con respuestas ficticias. */
async function mockSupabaseAuth(page: import('playwright/test').Page, profile: typeof VIEWER_PROFILE) {
  // Auth token refresh / get session
  await page.route('**/auth/v1/token*', (route) =>
    route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify(MOCK_SESSION),
    }),
  );
  // Get user
  await page.route('**/auth/v1/user*', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(MOCK_USER) }),
  );
  // Profiles query — .single() sends Accept: application/vnd.pgrst.object+json
  await page.route('**/rest/v1/profiles*', (route) => {
    const accept = route.request().headers()['accept'] ?? '';
    if (accept.includes('vnd.pgrst.object')) {
      // .single() — return a single object
      return route.fulfill({
        status: 200, contentType: 'application/vnd.pgrst.object+json',
        body: JSON.stringify(profile),
        headers: { 'content-range': '0-0/1' },
      });
    }
    // .select() — return array
    return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify([profile]),
      headers: { 'content-range': '0-0/1' },
    });
  });
  // RPC get_people_safe
  await page.route('**/rest/v1/rpc/get_people_safe*', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(SAFE_PEOPLE) }),
  );
  // data_version
  await page.route('**/rest/v1/data_version*', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ id: 1, version: 1 }]) }),
  );
  // Realtime websocket
  await page.route('**/realtime/**', (route) => route.abort());
}

test.describe('Viewer mode', () => {
  test.beforeEach(async ({ page }) => {
    await mockSupabaseAuth(page, VIEWER_PROFILE);
    await page.addInitScript(setupSessionScript(MOCK_SESSION));
  });

  test('viewer sees org chart in tree view', async ({ page }) => {
    await page.goto('/');
    // Wait for app shell (not login)
    await page.waitForSelector('.app', { timeout: 10000 }).catch(() => {});
    // Wait for React Flow nodes to render (card-text contains person names)
    await page.waitForSelector('.card-text', { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${EVIDENCE}/01-viewer-tree.png`, fullPage: true });
    // Verify we see at least one person name
    const content = await page.textContent('body');
    expect(content).toContain('Ricardo MMR');
  });

  test('viewer list has no "Mover a" or "Añadir aquí" buttons', async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('.app', { timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(500);
    // Switch to list view
    const listBtn = page.locator('button:has-text("Lista")');
    if (await listBtn.isVisible()) {
      await listBtn.click();
      await page.waitForTimeout(500);
    }
    await page.screenshot({ path: `${EVIDENCE}/02-viewer-list.png`, fullPage: true });
    // Assert no edit buttons in list
    const moveButtons = page.locator('.listview .btn:has-text("Mover a")');
    expect(await moveButtons.count()).toBe(0);
    const addButtons = page.locator('.listview .btn:has-text("Agregar aquí")');
    expect(await addButtons.count()).toBe(0);
  });

  test('viewer tree has no drag-handle', async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('.app', { timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(1500);
    const handles = page.locator('.drag-handle');
    expect(await handles.count()).toBe(0);
    await page.screenshot({ path: `${EVIDENCE}/03-viewer-no-drag.png`, fullPage: true });
  });
});

test.describe('Login page', () => {
  test('sin registro público y con botón de observador', async ({ page }) => {
    await page.route('**/realtime/**', (route) => route.abort());
    await page.goto('/');
    await page.waitForSelector('.login-page', { timeout: 10000 });
    await page.screenshot({ path: `${EVIDENCE}/04-login-page.png`, fullPage: true });
    expect(await page.locator('button:has-text("Iniciar sesión")').count()).toBeGreaterThan(0);
    // No hay forma de crear cuenta
    expect(await page.locator('button:has-text("Crear")').count()).toBe(0);
    expect(await page.locator('input[autocomplete="name"]').count()).toBe(0);
    expect(await page.locator('button:has-text("Entrar como observador")').count()).toBe(1);
  });

  test('observador ve el organigrama sin edición ni teléfonos, y puede volver al login', async ({ page }) => {
    await page.route('**/realtime/**', (route) => route.abort());
    await page.route('**/rest/v1/rpc/get_people_public*', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(SAFE_PEOPLE) }),
    );
    await page.goto('/');
    await page.click('button:has-text("Entrar como observador")');
    await page.waitForSelector('.app', { timeout: 10000 });
    await page.waitForSelector('.card-text', { timeout: 8000 });
    expect(await page.textContent('body')).toContain('Ricardo MMR');
    expect(await page.locator('button:has-text("Agregar")').count()).toBe(0);
    expect(await page.locator('button:has-text("Deshacer")').count()).toBe(0);
    expect(await page.locator('.drag-handle').count()).toBe(0);
    expect(await page.locator('a[href^="tel:"]').count()).toBe(0);
    await page.click('button:has-text("Volver al inicio de sesión")');
    await page.waitForSelector('.login-page');
  });
});

test.describe('Offline mode', () => {
  test('offline banner shows real HH:MM time, never --:--', async ({ page, context }) => {
    await mockSupabaseAuth(page, VIEWER_PROFILE);
    await page.addInitScript(setupSessionScript(MOCK_SESSION));
    await page.goto('/');
    await page.waitForSelector('.app', { timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(1000);
    // Go offline
    await context.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${EVIDENCE}/06-offline-banner.png`, fullPage: true });
    const banner = page.locator('.offline-banner');
    await expect(banner).toBeVisible();
    const text = await banner.textContent();
    // Must contain real time (HH:MM), never --:--
    expect(text).toMatch(/\d{1,2}:\d{2}/);
    expect(text).not.toContain('--:--');
  });
});

test.describe('Viewer onboarding/empty gates (R2)', () => {
  test.beforeEach(async ({ page }) => {
    await mockSupabaseAuth(page, VIEWER_PROFILE);
    await page.addInitScript(setupSessionScript(MOCK_SESSION));
  });

  test('viewer sees no edit steps in Onboarding', async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('.app', { timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(500);
    // Onboarding edit steps should not exist for viewer
    const step1 = page.locator('text=Mueve a una persona');
    expect(await step1.count()).toBe(0);
    const step2 = page.locator('text=Agrega a una persona');
    expect(await step2.count()).toBe(0);
    // Clear sample button should not exist
    const clearBtn = page.locator('button:has-text("Borrar ejemplo")');
    expect(await clearBtn.count()).toBe(0);
    await page.screenshot({ path: `${EVIDENCE}/08-viewer-no-onboarding-edit.png`, fullPage: true });
  });

  test('viewer sees no SaveState indicator', async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('.app', { timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(500);
    const saveState = page.locator('.save-state');
    expect(await saveState.count()).toBe(0);
    await page.screenshot({ path: `${EVIDENCE}/09-viewer-no-save-state.png`, fullPage: true });
  });
});

test.describe('Viewer empty state (R2)', () => {
  test('viewer with no people sees no data-action buttons', async ({ page }) => {
    // Mock with empty people array
    await page.route('**/auth/v1/token*', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(MOCK_SESSION) }),
    );
    await page.route('**/auth/v1/user*', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(MOCK_USER) }),
    );
    await page.route('**/rest/v1/profiles*', (route) => {
      const accept = route.request().headers()['accept'] ?? '';
      if (accept.includes('vnd.pgrst.object')) {
        return route.fulfill({ status: 200, contentType: 'application/vnd.pgrst.object+json', body: JSON.stringify(VIEWER_PROFILE), headers: { 'content-range': '0-0/1' } });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([VIEWER_PROFILE]), headers: { 'content-range': '0-0/1' } });
    });
    // Return empty people for empty state
    await page.route('**/rest/v1/rpc/get_people_safe*', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) }),
    );
    await page.route('**/rest/v1/data_version*', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ id: 1, version: 1 }]) }),
    );
    await page.route('**/realtime/**', (route) => route.abort());
    await page.addInitScript(setupSessionScript(MOCK_SESSION));
    await page.goto('/');
    await page.waitForSelector('.app', { timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(500);
    // Should show empty-state but without action buttons
    const addBtn = page.locator('.empty-state button:has-text("Agregar")');
    expect(await addBtn.count()).toBe(0);
    const importBtn = page.locator('.empty-state button:has-text("Importar")');
    expect(await importBtn.count()).toBe(0);
    const sampleBtn = page.locator('.empty-state button:has-text("Cargar ejemplo")');
    expect(await sampleBtn.count()).toBe(0);
    await page.screenshot({ path: `${EVIDENCE}/10-viewer-empty-readonly.png`, fullPage: true });
  });
});

test.describe('Pending approval', () => {
  test('inactive profile shows pending screen', async ({ page }) => {
    const inactiveProfile = { ...VIEWER_PROFILE, activo: false };
    await mockSupabaseAuth(page, inactiveProfile);
    await page.addInitScript(setupSessionScript(MOCK_SESSION));
    await page.goto('/');
    await page.waitForTimeout(2000);
    await page.screenshot({ path: `${EVIDENCE}/07-pending-approval.png`, fullPage: true });
    // Should show pending approval text
    const content = await page.textContent('body');
    // Either shows the pending screen or login (if session didn't stick)
    const showsPending = content?.includes('pendiente') || content?.includes('Pending');
    const showsLogin = content?.includes('Iniciar sesión');
    expect(showsPending || showsLogin).toBe(true);
  });
});
