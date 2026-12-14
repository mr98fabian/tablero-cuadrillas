import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { normalizeUsername, resolveLoginId, USERNAME_EMAIL_DOMAIN, usernameToEmail } from '../src/lib/loginId';

const internal = (u: string) => `${u}@${USERNAME_EMAIL_DOMAIN}`;

describe('login por usuario o correo', () => {
  it('mapea ricardopinto al correo interno', () => {
    expect(resolveLoginId('ricardopinto')).toEqual({ ok: true, kind: 'username', email: 'ricardopinto@usuarios.ricardocuadrilla.com' });
    expect(usernameToEmail('ricardopinto')).toBe(internal('ricardopinto'));
  });

  it('normaliza: trim y minúsculas', () => {
    expect(normalizeUsername('  RicardoPinto \t')).toBe('ricardopinto');
    expect(resolveLoginId('  RICARDOPINTO  ')).toEqual({ ok: true, kind: 'username', email: internal('ricardopinto') });
    expect(resolveLoginId('Ricardo.Pinto_2-x')).toEqual({ ok: true, kind: 'username', email: internal('ricardo.pinto_2-x') });
  });

  it('un correo pasa tal cual (solo trim), el owner entra igual', () => {
    expect(resolveLoginId('  Owner.Real@Ejemplo.com ')).toEqual({ ok: true, kind: 'email', email: 'Owner.Real@Ejemplo.com' });
    expect(resolveLoginId('a+b@sub.dominio.mx')).toEqual({ ok: true, kind: 'email', email: 'a+b@sub.dominio.mx' });
  });

  it.each([
    ['vacío', ''],
    ['solo espacios', '   '],
    ['espacio interno', 'ricardo pinto'],
    ['muy corto', 'ab'],
    ['demasiado largo (33)', 'a'.repeat(33)],
    ['unicode / acento', 'ricárdo'],
    ['ñ', 'peña'],
    ['emoji', 'ricardo😀'],
    ['empieza con punto', '.ricardo'],
    ['termina con guion', 'ricardo-'],
    ['separadores seguidos', 'ricardo..pinto'],
    ['símbolos', 'ricardo!pinto'],
    ['@ al final', 'ricardopinto@'],
    ['@ al inicio', '@ricardopinto'],
    ['dos @', 'a@b@c.com'],
    ['dominio sin punto', 'ricardo@localhost'],
    ['espacio en correo', 'ricardo pinto@ejemplo.com'],
  ])('rechaza formato inválido: %s', (_n, v) => {
    expect(resolveLoginId(v)).toEqual({ ok: false });
  });

  it('acepta los límites de longitud (3 y 32)', () => {
    expect(resolveLoginId('abc').ok).toBe(true);
    expect(resolveLoginId('a'.repeat(32)).ok).toBe(true);
  });
});

describe('sin registro ni fuga del correo interno', () => {
  const SRC = join(__dirname, '..', 'src');
  const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
  const files = walk(SRC).filter((f) => /\.(tsx?|css)$/.test(f));

  it('nadie llama signUp ni consulta si un usuario existe', () => {
    for (const f of files) {
      const t = readFileSync(f, 'utf8');
      expect(t, f).not.toMatch(/signUp\s*\(/);
      expect(t, f).not.toMatch(/auth\.admin|listUsers|getUserByEmail|signInWithOtp/);
    }
  });

  it('el dominio interno vive en una sola constante y no aparece en la UI ni en textos', () => {
    const hits = files.filter((f) => readFileSync(f, 'utf8').includes(USERNAME_EMAIL_DOMAIN));
    expect(hits.map((f) => f.slice(SRC.length + 1))).toEqual(['lib/loginId.ts']);
  });

  it('signIn no devuelve mensajes crudos de Supabase', () => {
    const t = readFileSync(join(SRC, 'lib/auth.tsx'), 'utf8');
    expect(t).not.toMatch(/return\s+error\.message/);
  });
});
