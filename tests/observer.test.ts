/**
 * Observador público seguro: mapeo sin phone/badge, alertas, y revisión estática de la UI
 * (sin signup, botón observador, ningún control de edición fuera de useCanEdit).
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import { safeRowToPerson, sanitizeSafePeople, type PeopleRow } from '../src/lib/repository';
import { computeAlerts, missingRequired } from '../src/lib/alerts';
import { buildTree } from '../src/lib/counts';
import { tr } from '../src/lib/i18n';
import type { Person } from '../src/lib/types';

const row = (over: Partial<PeopleRow> = {}): PeopleRow => ({
  id: 'x1', name: 'Persona Ficticia', nickname: null, role: 'journeyman', title: null, parent_id: null,
  building: 'A', phone: null, certs: [], circuits_assigned: null, circuits_done: null, vacant: false, ...over,
});

describe('mapeo público: phone/badge fuera aunque la entrada los traiga', () => {
  it('fuerza phone null aunque el servidor lo enviara', () => {
    const p = safeRowToPerson(row({ phone: '555-0000' }));
    expect(p.phone).toBeUndefined();
    expect(JSON.stringify(p)).not.toContain('555-0000');
  });
  it('filtra badges (exacto, minúsculas, gafete) y conserva el resto', () => {
    const p = safeRowToPerson(row({
      certs: [
        { type: 'Badge de sitio', expires: '2030-01-01' },
        { type: 'BADGE contratista', expires: null },
        { type: 'Gafete', expires: null },
        { type: 'OSHA 10', expires: '2030-01-01' },
      ],
    }));
    expect(p.certs).toEqual([{ type: 'OSHA 10', expires: '2030-01-01' }]);
  });
  it('tolera certs null y tipos raros', () => {
    expect(safeRowToPerson(row({ certs: null as unknown as PeopleRow['certs'] })).certs).toEqual([]);
    expect(() => safeRowToPerson(row({ certs: [{ type: null as unknown as string, expires: null }] }))).not.toThrow();
  });
  it('sanitizeSafePeople limpia caché contaminada', () => {
    const dirty: Person[] = [{ id: 'a', name: 'A', role: 'journeyman', parentId: null, building: '', phone: '555-1', certs: [{ type: 'Badge de sitio', expires: null }, { type: 'CPR', expires: null }] }];
    const [c] = sanitizeSafePeople(dirty);
    expect(c!.phone).toBeUndefined();
    expect(c!.certs.map((x) => x.type)).toEqual(['CPR']);
  });
});

describe('alertas sin badges', () => {
  const person: Person = { id: 'j', name: 'J', role: 'journeyman', parentId: null, building: '', certs: [{ type: 'OSHA 10', expires: null }] };
  it('con badges disponibles se avisa la falta', () => expect(missingRequired(person)).toContain('Badge de sitio'));
  it('observador/viewer (checkBadge=false): no hay falsa alerta de badge', () => {
    expect(missingRequired(person, Date.now(), false)).toEqual([]);
    const alerts = computeAlerts(buildTree([person]), Date.now(), false);
    expect(alerts.some((a) => a.kind === 'missingReq')).toBe(false);
  });
});

// ─── Revisión estática del código fuente ────────────────────────────────────

const SRC = join(__dirname, '..', 'src');
const read = (rel: string) => readFileSync(join(SRC, rel), 'utf8');
function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
}
const allSrc = walk(SRC).filter((f) => /\.(tsx?|css)$/.test(f));

describe('sin registro público en el cliente', () => {
  it('ningún archivo de src llama signUp ni muestra «Crear cuenta»', () => {
    for (const f of allSrc) {
      const txt = readFileSync(f, 'utf8');
      expect(txt, f).not.toMatch(/signUp\s*\(/);
      expect(txt, f).not.toMatch(/signupAction|switchToSignup|signupSuccess|Crear cuenta|Create account/);
    }
  });
  it('LoginPage pide usuario o correo + contraseña y no tiene modo signup', () => {
    const t = read('components/LoginPage.tsx');
    expect(t).toContain('signIn(');
    expect(t).toContain('resolveLoginId(');
    expect(t).toContain('autoComplete="username"');
    expect(t).toContain("type=\"password\"");
    expect(t).not.toMatch(/signUp|'signup'|autoComplete="new-password"|autoComplete="name"/);
  });
  it('nada de service_role en el cliente', () => {
    for (const f of allSrc) expect(readFileSync(f, 'utf8'), f).not.toMatch(/service_role/);
  });
});

describe('botón observador (ES/EN)', () => {
  it('LoginPage lo ofrece y llama enterPublic', () => {
    const t = read('components/LoginPage.tsx');
    expect(t).toContain("t('observerEnter')");
    expect(t).toContain('onClick={enterPublic}');
  });
  it('textos ES y EN coherentes', () => {
    expect(tr('es', 'observerEnter')).toBe('Entrar como observador');
    expect(tr('en', 'observerEnter')).toBe('Enter as observer');
    for (const k of ['observerHint', 'observerLabel', 'observerExit', 'loginNoSignup'] as const) {
      expect(tr('es', k)).toBeTruthy();
      expect(tr('en', k)).toBeTruthy();
      expect(tr('es', k)).not.toBe(tr('en', k));
    }
  });
  it('Header ofrece salida clara de vuelta al login', () => {
    const t = read('components/Chrome.tsx');
    expect(t).toContain('exitPublic');
    expect(t).toContain("t('observerExit')");
  });
});

describe('observador: ningún control de edición ni dato sensible', () => {
  it('useCanEdit delega en canEditRole (solo admin)', () => {
    expect(read('components/Chrome.tsx')).toMatch(/return canEditRole\(role, online\)/);
    expect(read('store.ts')).toMatch(/canEditRole\(get\(\)\.role, get\(\)\.online\)/);
  });
  it('App: sheets de edición, usuarios y atajo «m» condicionados', () => {
    const t = read('App.tsx');
    expect(t).toMatch(/canEdit && sheet\?\.type === 'move'/);
    expect(t).toMatch(/canEdit && sheet\?\.type === 'add'/);
    expect(t).toMatch(/canEdit && sheet\?\.type === 'import'/);
    expect(t).toMatch(/canEdit && sheet\?\.type === 'draft'/);
    expect(t).toMatch(/role === 'owner' && sheet\?\.type === 'users'/);
    expect(t).toMatch(/canEditRole\(s\.role, s\.online\)/);
  });
  it('cada superficie con acciones de edición usa useCanEdit', () => {
    for (const f of ['components/Chrome.tsx', 'components/MoreSheet.tsx', 'components/PersonPanel.tsx', 'components/TreeView.tsx', 'components/ListView.tsx', 'components/Onboarding.tsx']) {
      expect(read(f), f).toContain('useCanEdit');
    }
    // Poster y borrador son vistas de lectura/impresión: no contienen acciones de datos
    expect(read('components/PosterSheet.tsx')).not.toMatch(/\b(updatePerson|movePerson|deletePerson|addPeople|replaceAll)\b/);
  });
  it('el poster/impresión no usa teléfonos', () => {
    expect(read('components/PosterSheet.tsx')).not.toMatch(/\.phone|tel:/);
  });
  it('la tabla people solo se toca desde repository.ts y UserPanel (owner)', () => {
    for (const f of allSrc.filter((x) => /\.tsx?$/.test(x))) {
      const txt = readFileSync(f, 'utf8');
      if (/from\('people'\)/.test(txt)) expect(f).toMatch(/repository\.ts$|UserPanel\.tsx$/);
    }
  });
});

describe('repository: observador usa SOLO la RPC pública y caché propia', () => {
  const t = read('lib/repository.ts');
  it('rama public llama get_people_public y no la tabla', () => {
    const pub = t.slice(t.indexOf("role === 'public'"), t.indexOf("role === 'viewer'"));
    expect(pub).toContain("rpc('get_people_public')");
    expect(pub).not.toContain("from('people')");
    expect(pub).not.toContain('get_people_safe');
  });
  it('savePeople solo escribe si el rol puede editar', () => {
    expect(t).toMatch(/!canEditRole\(role, true\)/);
  });
  it('realtime: public no se suscribe a postgres_changes', () => {
    const rt = t.slice(t.indexOf('export function subscribeRealtime'));
    const pubBranch = rt.slice(rt.indexOf("role === 'public'"), rt.indexOf("role === 'viewer'"));
    expect(pubBranch).not.toContain('postgres_changes');
    expect(pubBranch).toContain('setInterval');
    expect(pubBranch).toContain('visibilitychange');
  });
  it('store: borrador local solo para admin y reinicio al cambiar de rol', () => {
    const s = read('store.ts');
    // Borrador: solo admin, solo con hidratación remota y solo si es de la misma versión del servidor.
    expect(s).toMatch(/if \(canEditRole\(role, true\) && hydrated && stored\)/);
    expect(s).toMatch(/set\(\{ ready: false, hydrated: false, people: \[\]/);
  });
});
