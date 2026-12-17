/**
 * Núcleo de la puerta `/f/*` (server/fb/gate.ts): función pura, sin red.
 * Token de PRUEBA generado en cada corrida (nunca un token real; el real solo vive como SHA-256 en Vercel).
 */
import { randomBytes } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { handleGate, NOT_FOUND_BODY_PREFIX, type GateEnv, type GateRateLimiter } from '../../server/fb/gate';
import { launchKey, sha256Hex, signSession, verifySession, COOKIE_NAME, SESSION_MAX_AGE_S } from '../../server/fb/session';

const TOKEN = randomBytes(32).toString('base64url'); // 43 caracteres, solo para esta corrida
const SECRET = randomBytes(32).toString('base64url');
let env: GateEnv;
const NOW = 1_800_000_000_000;

beforeAll(async () => {
  env = { tokenSha256: await sha256Hex(TOKEN), cookieSecret: SECRET, sessionVersion: '1' };
});

function memLimiter(limit = 5) {
  const fails = new Map<string, number>();
  const lim: GateRateLimiter & { fails: Map<string, number> } = {
    fails,
    async blocked(k) { return (fails.get(k) ?? 0) >= limit; },
    async fail(k) { fails.set(k, (fails.get(k) ?? 0) + 1); },
  };
  return lim;
}

const req = (path: string, cookie: string | null = null, ip = '203.0.113.7') => ({
  method: 'GET', url: `https://ejemplo.test${path}`, cookie, ip, vercelId: 'cle1::abcde-1-xyz',
});

async function validCookie(v = '1', iat = Math.floor(NOW / 1000)) {
  return `${COOKIE_NAME}=${await signSession(SECRET, v, iat)}`;
}

describe('puerta /f/: 404 idéntico', () => {
  it('token malo, token vacío, /f/, /f y rutas anidadas → el MISMO 404 (cuerpo, tipo y cabeceras)', async () => {
    const deps = { now: () => NOW, rate: memLimiter(100) };
    const paths = ['/f/', '/f', '/f/x7KdMALO-pero-con-forma-de-token-aaaaaaaaaaaa', '/f/a/b', '/f/assets/index.js', '/f/manifest.webmanifest', '/f/l/1.abc', '/f/sw.js', '/f//'];
    const outs = await Promise.all(paths.map((p) => handleGate(req(p), env, deps)));
    for (const o of outs) {
      expect(o.kind).toBe('response');
      if (o.kind !== 'response') return;
      expect(o.status).toBe(404);
      expect(o.body.startsWith(NOT_FOUND_BODY_PREFIX)).toBe(true);
      expect(o.body).toBe('The page could not be found\n\nNOT_FOUND\n\ncle1::abcde-1-xyz\n');
      expect(o.headers['Content-Type']).toBe('text/plain; charset=utf-8');
      expect(o.headers['X-Robots-Tag']).toBe('noindex, nofollow');
      expect(o.headers['Set-Cookie']).toBeUndefined();
    }
    const sig = (o: (typeof outs)[number]) => JSON.stringify(o);
    expect(new Set(outs.map(sig)).size).toBe(1); // byte a byte iguales
  });

  it('sin configuración completa en el servidor → 404 incluso con el token correcto (falla cerrada)', async () => {
    const deps = { now: () => NOW };
    for (const bad of [{}, { ...env, tokenSha256: '' }, { ...env, cookieSecret: 'corto' }, { ...env, sessionVersion: '' }, { ...env, tokenSha256: 'no-hex' }]) {
      const o = await handleGate(req(`/f/${TOKEN}`), bad as GateEnv, deps);
      expect(o.kind === 'response' && o.status).toBe(404);
    }
  });
});

describe('puerta /f/: entrada con token', () => {
  it('token válido → 302 a /f/ con cookie httpOnly firmada, 180 días, sin referer, noindex', async () => {
    const o = await handleGate(req(`/f/${TOKEN}`), env, { now: () => NOW });
    expect(o.kind).toBe('response');
    if (o.kind !== 'response') return;
    expect(o.status).toBe(302);
    expect(o.headers.Location).toBe('/f/');
    expect(o.headers['Referrer-Policy']).toBe('no-referrer');
    expect(o.headers['X-Robots-Tag']).toBe('noindex, nofollow');
    expect(o.headers['Cache-Control']).toBe('no-store');
    const c = o.headers['Set-Cookie']!;
    expect(c).toMatch(new RegExp(`^${COOKIE_NAME}=[^;]+; Path=/; Max-Age=${SESSION_MAX_AGE_S}; HttpOnly; Secure; SameSite=Lax$`));
    expect(c).not.toContain(TOKEN); // el token jamás viaja en la cookie
    const value = c.split(';')[0]!.split('=')[1]!;
    expect(await verifySession(SECRET, '1', value, NOW)).toBe(true);
    expect(o.body).not.toContain(TOKEN);
  });

  it('el token con query o barra final también entra; con mayúsculas cambiadas NO', async () => {
    const ok = await handleGate(req(`/f/${TOKEN}/`), env, { now: () => NOW });
    expect(ok.kind === 'response' && ok.status).toBe(302);
    const ok2 = await handleGate(req(`/f/${TOKEN}?utm=x`), env, { now: () => NOW });
    expect(ok2.kind === 'response' && ok2.status).toBe(302);
    const flipped = TOKEN.replace(/[a-z]/, (ch) => ch.toUpperCase());
    if (flipped !== TOKEN) {
      const bad = await handleGate(req(`/f/${flipped}`), env, { now: () => NOW });
      expect(bad.kind === 'response' && bad.status).toBe(404);
    }
  });
});

describe('puerta /f/: sesión por cookie', () => {
  it('cookie válida: /f/ → rewrite al shell; assets → next; noindex en ambos', async () => {
    const cookie = await validCookie();
    const shell = await handleGate(req('/f/', cookie), env, { now: () => NOW });
    expect(shell.kind).toBe('rewrite');
    if (shell.kind === 'rewrite') {
      expect(shell.to).toBe('/f/index.html');
      expect(shell.headers['X-Robots-Tag']).toBe('noindex, nofollow');
    }
    const asset = await handleGate(req('/f/assets/index-abc.js', cookie), env, { now: () => NOW });
    expect(asset.kind).toBe('next');
    if (asset.kind === 'next') expect(asset.headers['X-Robots-Tag']).toBe('noindex, nofollow');
  });

  it('cookie con session_version vieja → rechazo (404), aunque la firma sea buena', async () => {
    const old = await validCookie('0');
    const o = await handleGate(req('/f/', old), env, { now: () => NOW });
    expect(o.kind === 'response' && o.status).toBe(404);
  });

  it('cookie con firma alterada, de otro secreto, caducada o del futuro → 404', async () => {
    const good = (await validCookie()).split('=')[1]!;
    const tampered = good.slice(0, -2) + (good.endsWith('AA') ? 'BB' : 'AA');
    const other = await signSession(randomBytes(32).toString('base64url'), '1', Math.floor(NOW / 1000));
    const expired = await signSession(SECRET, '1', Math.floor(NOW / 1000) - SESSION_MAX_AGE_S - 10);
    const future = await signSession(SECRET, '1', Math.floor(NOW / 1000) + 3600);
    for (const v of [tampered, other, expired, future, '', 'basura', '1.2']) {
      const o = await handleGate(req('/f/', `${COOKIE_NAME}=${v}`), env, { now: () => NOW });
      expect(o.kind === 'response' && o.status, v).toBe(404);
    }
  });

  it('manifest dinámico SOLO con cookie: start_url pasa por la puerta (/f/l/<llave de arranque>) sin el token', async () => {
    const cookie = await validCookie();
    const o = await handleGate(req('/f/manifest.webmanifest', cookie), env, { now: () => NOW });
    expect(o.kind).toBe('response');
    if (o.kind !== 'response') return;
    expect(o.status).toBe(200);
    expect(o.headers['Content-Type']).toBe('application/manifest+json; charset=utf-8');
    expect(o.headers['Cache-Control']).toBe('private, no-store');
    const m = JSON.parse(o.body) as Record<string, unknown>;
    expect(m.id).toBe('/f/');
    expect(m.scope).toBe('/f/');
    expect(m.display).toBe('standalone');
    expect(String(m.start_url)).toBe(`/f/l/${await launchKey(SECRET, '1')}`);
    expect(o.body).not.toContain(TOKEN);
    const noCookie = await handleGate(req('/f/manifest.webmanifest'), env, { now: () => NOW });
    expect(noCookie.kind === 'response' && noCookie.status).toBe(404);
  });

  it('llave de arranque válida → nueva cookie + 302 /f/; con versión vieja (tras rotación) → 404', async () => {
    const lk = await launchKey(SECRET, '1');
    const o = await handleGate(req(`/f/l/${lk}`), env, { now: () => NOW });
    expect(o.kind === 'response' && o.status).toBe(302);
    if (o.kind === 'response') expect(o.headers['Set-Cookie']).toMatch(new RegExp(`^${COOKIE_NAME}=`));
    const rotated = { ...env, sessionVersion: '2' };
    const old = await handleGate(req(`/f/l/${lk}`), rotated, { now: () => NOW });
    expect(old.kind === 'response' && old.status).toBe(404);
  });

  it('rotación: token viejo → 404, cookie vieja → 404; el token nuevo entra', async () => {
    const NEW = randomBytes(32).toString('base64url');
    const rotated: GateEnv = { tokenSha256: await sha256Hex(NEW), cookieSecret: SECRET, sessionVersion: '2' };
    const oldTok = await handleGate(req(`/f/${TOKEN}`), rotated, { now: () => NOW });
    expect(oldTok.kind === 'response' && oldTok.status).toBe(404);
    const oldCookie = await handleGate(req('/f/', await validCookie('1')), rotated, { now: () => NOW });
    expect(oldCookie.kind === 'response' && oldCookie.status).toBe(404);
    const fresh = await handleGate(req(`/f/${NEW}`), rotated, { now: () => NOW });
    expect(fresh.kind === 'response' && fresh.status).toBe(302);
  });
});

describe('puerta /f/: rate limit (contador de fallos)', () => {
  it('cuenta solo intentos fallidos; al pasar el límite corta incluso con el token correcto (mismo 404)', async () => {
    const rate = memLimiter(3);
    const deps = { now: () => NOW, rate };
    for (let i = 0; i < 3; i++) {
      const o = await handleGate(req(`/f/intento-malo-${i}-aaaaaaaaaaaaaaaaaaaaaaaaaaaa`), env, deps);
      expect(o.kind === 'response' && o.status).toBe(404);
    }
    expect([...rate.fails.values()]).toEqual([3]);
    const blocked = await handleGate(req(`/f/${TOKEN}`), env, deps);
    expect(blocked.kind === 'response' && blocked.status).toBe(404);
    if (blocked.kind === 'response') expect(blocked.headers['Set-Cookie']).toBeUndefined();
    // Otra IP no queda bloqueada.
    const other = await handleGate(req(`/f/${TOKEN}`, null, '198.51.100.9'), env, deps);
    expect(other.kind === 'response' && other.status).toBe(302);
  });

  it('la clave del limitador es un hash (nunca la IP en claro) y un acierto no cuenta como fallo', async () => {
    const rate = memLimiter(3);
    await handleGate(req(`/f/${TOKEN}`), env, { now: () => NOW, rate });
    expect(rate.fails.size).toBe(0);
    await handleGate(req('/f/malo-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'), env, { now: () => NOW, rate });
    const [k] = [...rate.fails.keys()];
    expect(k).toMatch(/^[0-9a-f]{64}$/);
    expect(k).not.toContain('203.0.113.7');
  });

  it('si el limitador falla (red), la puerta sigue respondiendo (abre el limitador, no la puerta)', async () => {
    const broken: GateRateLimiter = { blocked: async () => { throw new Error('x'); }, fail: async () => { throw new Error('y'); } };
    const ok = await handleGate(req(`/f/${TOKEN}`), env, { now: () => NOW, rate: broken });
    expect(ok.kind === 'response' && ok.status).toBe(302);
    const bad = await handleGate(req('/f/malo-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'), env, { now: () => NOW, rate: broken });
    expect(bad.kind === 'response' && bad.status).toBe(404);
  });
});

describe('sha256Hex', () => {
  it('coincide con node:crypto', async () => {
    const { createHash } = await import('node:crypto');
    expect(await sha256Hex('abc')).toBe(createHash('sha256').update('abc').digest('hex'));
  });
});
