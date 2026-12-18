/**
 * Captura de evidencia del plano a 390×844 usando el servidor local fb.
 * Uso: FB_E2E_TOKEN=<token> npx esbuild scripts/captura-mapa.ts --bundle --platform=node --format=esm --packages=external --outfile=node_modules/.cache/captura-mapa.mjs && node node_modules/.cache/captura-mapa.mjs
 * O mejor: usar con el server e2e:
 *   npx playwright test -c playwright.fb.config.ts --grep "captura-mapa" (si existe)
 */
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const OUT = process.env.EVIDENCE_DIR ?? '/Users/fabianmurillo/Workspace/mision-bitacora-v1-brief/evidencia-ronda-mapa';
const TOKEN = process.env.FB_E2E_TOKEN ?? 'test-token-mapa';
const PORT = Number(process.env.PORT ?? 4180);
mkdirSync(OUT, { recursive: true });

async function main() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const page = await ctx.newPage();

  // Usar el servidor fb-local que maneja autenticación
  await page.goto(`http://localhost:${PORT}/f/${TOKEN}`);
  await page.waitForSelector('.fb-mapa-wrap', { timeout: 15000 });
  await page.waitForTimeout(600); // esperar render completo + animaciones

  // Captura 1: plano completo (vista inicial)
  await page.screenshot({ path: `${OUT}/mapa-completo-390x844.png`, fullPage: false });
  console.log(`✓ ${OUT}/mapa-completo-390x844.png`);

  // Captura 2: zoom a zona Switchgear (hacer tap en zona)
  const zonaSwgr = page.locator('[data-zona="swgr"]');
  if (await zonaSwgr.count()) {
    await zonaSwgr.tap();
    await page.waitForTimeout(400); // esperar animación de zoom
    await page.screenshot({ path: `${OUT}/mapa-zona-swgr-390x844.png`, fullPage: false });
    console.log(`✓ ${OUT}/mapa-zona-swgr-390x844.png`);
  }

  await browser.close();
  console.log('Capturas completadas');
}

main().catch((e) => { console.error(e); process.exit(1); });
