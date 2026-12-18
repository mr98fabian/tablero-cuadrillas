# Bitácora del Foreman V1 — guía de operación

PWA offline-first bajo `ricardocuadrilla.com/f/<TOKEN>`. Todo el contenido es **FICTICIO** (edificio F-301).
Código: `src/bitacora/` (app), `src/data/f301.ts` + `src/data/secuencias-f301.ts` (catálogo),
`server/fb/` + `api/fb/` + `middleware.ts` (puerta y API), `supabase/foreman.sql` (datos).

## 1. Puesta en marcha (una sola vez, ~10 min)

1. **Supabase → SQL Editor**: pega y ejecuta `supabase/foreman.sql` completo. Es idempotente (se puede correr de nuevo).
   Crea tablas `fb_*` append-only (RLS activo sin policies, solo `service_role`), funciones `fb_*` y el bucket privado `fb-media` (10 MB, jpeg/webp/m4a/webm).
2. **Generar el link** en TU terminal: `node scripts/fb-token.mjs`. El token solo aparece en pantalla; no se guarda en disco.
3. **Vercel → Settings → Environment Variables** (Production y Preview; nunca con prefijo `VITE_`):
   `FB_TOKEN_SHA256`, `FB_COOKIE_SECRET` (≥32 caracteres), `FB_SESSION_VERSION` (=1).
   Deben existir ya `SUPABASE_URL` (o `VITE_SUPABASE_URL`) y `SUPABASE_SERVICE_ROLE_KEY`.
   Si falta cualquiera de las FB_*, `/f/*` responde 404 (falla cerrada).
4. **Redeploy** (las variables no aplican a deployments anteriores).
5. **Regla WAF** (Vercel → Firewall → Custom Rule): *Request path starts with `/f/`* → **Rate limit** 30 req / 60 s por IP → Deny (429).
   Respaldo ya incluido: el middleware bloquea una IP tras 20 intentos fallidos en 10 min (tabla `fb_gate_fails`).
6. Abre el link en el teléfono → la app hace 302 a `/f/` (el token sale de la barra) → **Instalar** (Ajustes → Instalar).
7. **No** agregues `Disallow: /f/` a robots.txt ni un sitemap: eso publicaría la ruta. `noindex` va por cabecera `X-Robots-Tag` y meta.

## 2. Rotar el link (si se filtró o cambia el equipo)

1. `node scripts/fb-token.mjs` → nuevo `FB_TOKEN_SHA256`.
2. Vercel: reemplaza `FB_TOKEN_SHA256` y sube `FB_SESSION_VERSION` en 1 (invalida TODAS las cookies y el ícono instalado).
3. **Redeploy** (tarda unos minutos; hasta que termine, el link viejo sigue vivo).
4. Reparte el link nuevo. Los teléfonos ven «Link revocado»: si tenían pendientes sin subir, los conservan y se suben al entrar con el link nuevo (o «Copiar mis pendientes»). Si no tenían pendientes, se borra lo local.
5. Los datos del servidor no se tocan.

## 3. Prueba de aceptación en ANDROID (Galaxy S25) — plataforma oficial

1. Chrome → abre el link → «Instalar app» (o Ajustes → Instalar). Verifica en Ajustes: «Almacenamiento persistente: concedido».
2. Activa **modo avión**. Abre la app desde el ícono: debe cargar el plano.
3. Toca SWGR-A → Iniciar → marca los pasos con «HECHO» (solo deja el siguiente; los otros dicen «🔒 Primero el paso N»).
4. Registrar: un problema con chip «NO TOCAR», una foto, una nota de voz, una idea.
5. Bitácora → «Cerrar turno»: revisa que cada línea del resumen sea tocable y lleve a su entrada. Copia el resumen.
6. Cierra la app del todo. Quita el modo avión / conéctate al WiFi del sitio. Abre la app: el contador de pendientes baja a 0 sola («se sincroniza solo cuando agarra el WiFi»).
7. En otro teléfono/PC con el link: el historial muestra lo mismo (fotos y voz incluidas).

## 4. Prueba en iPhone — **PENDIENTE** (fase final, no bloqueante; 2 minutos)

1. Safari → abre el link → Compartir → **Agregar a pantalla de inicio** (en iPhone es obligatorio instalarla: en Safari normal, iOS puede borrar los datos tras 7 días sin uso).
2. Abre desde el ícono → Ajustes: anota «Almacenamiento persistente» y el uso.
3. Modo avión → cierra y reabre desde el ícono: debe cargar el plano.
4. Registra 1 hecho + 1 foto + 1 voz. Quita el modo avión → abre la app → pendientes = 0.
5. Si algo falla, anota modelo/iOS y qué pantalla se vio.

## 5. Pruebas automáticas

- Unitarias e integración (PGlite): `npx vitest run tests/fb`.
- E2E local (servidor que emula Vercel + Supabase sobre PGlite, 390×844, modo avión real):
  `npx playwright test -c playwright.fb.config.ts`. Evidencia (capturas + conteos JSON): `EVIDENCE_DIR=/ruta` (por defecto `test-results/fb-e2e`).
- E2E contra un **preview deployment real** (el middleware solo corre en Vercel):
  ```
  FB_PREVIEW_URL=https://<deployment>.vercel.app FB_PREVIEW_TOKEN=<token del entorno Preview> \
  VERCEL_BYPASS=<Protection Bypass for Automation> npx playwright test -c playwright.fb-preview.config.ts
  ```
  `VERCEL_BYPASS` se genera en Vercel → Settings → Deployment Protection → Protection Bypass for Automation.
  Con `FB_PREVIEW_WRITE=1` además escribe 1 entrada ficticia «[e2e preview]» y prueba que repetirla no duplica.

## 6. Datos

- Tablas append-only: nada se edita ni se borra; los cambios de estado (problema resuelto, idea adoptada, corrida abortada…) son eventos en `fb_state_events`.
- IDs generados en el teléfono (`crypto.randomUUID()`), por eso reintentar nunca duplica (`on conflict do nothing`).
- El cierre de turno guarda un resumen versionado (`fb_day_summaries`); el detalle crudo se queda intacto.
- Fotos y voz: bucket privado `fb-media`, ruta `fb/AAAA/MM/<uuid>.<ext>`, URLs firmadas de 10 min.
