/**
 * Permisos puros (src/lib/permissions.ts), usados por el store y la UI:
 * solo el rol admin activo edita (y online); owner/viewer/public no.
 */
import { describe, it, expect } from 'vitest';
import { canEditRole, roleToCacheClass, isSafeRole } from '../src/lib/permissions';

describe('canEditRole (solo admin, online)', () => {
  it('admin online → true', () => expect(canEditRole('admin', true)).toBe(true));
  it('owner online → false (cuentas/recuperación, no edita)', () => expect(canEditRole('owner', true)).toBe(false));
  it('viewer online → false', () => expect(canEditRole('viewer', true)).toBe(false));
  it('public online → false', () => expect(canEditRole('public', true)).toBe(false));
  it('admin offline → false', () => expect(canEditRole('admin', false)).toBe(false));
  it('null/undefined → false', () => {
    expect(canEditRole(null, true)).toBe(false);
    expect(canEditRole(undefined, true)).toBe(false);
  });
});

describe('roleToCacheClass', () => {
  it('public → public (jamás comparte caché con editor)', () => expect(roleToCacheClass('public')).toBe('public'));
  it('viewer → viewer', () => expect(roleToCacheClass('viewer')).toBe('viewer'));
  it('admin/owner → editor', () => {
    expect(roleToCacheClass('admin')).toBe('editor');
    expect(roleToCacheClass('owner')).toBe('editor');
  });
  it('public y viewer son roles seguros; admin/owner no', () => {
    expect(isSafeRole('public')).toBe(true);
    expect(isSafeRole('viewer')).toBe(true);
    expect(isSafeRole('admin')).toBe(false);
    expect(isSafeRole('owner')).toBe(false);
  });
});
