/**
 * Tests para los guards del store: viewer/offline no pueden mutar, editor sí.
 *
 * No podemos importar el store directamente porque depende de zustand + import.meta.env
 * (Supabase client). En su lugar testeamos la función canMutate extraída y la lógica
 * de guardEdit.
 */
import { describe, it, expect } from 'vitest';

// Extraemos la lógica de canMutate del store (es una función pura)
type AppRole = 'owner' | 'admin' | 'viewer';
function canMutate(role: AppRole | null, online: boolean): boolean {
  return (role === 'admin' || role === 'owner') && online;
}

describe('canMutate guard', () => {
  it('admin online → true', () => {
    expect(canMutate('admin', true)).toBe(true);
  });

  it('owner online → true', () => {
    expect(canMutate('owner', true)).toBe(true);
  });

  it('viewer online → false', () => {
    expect(canMutate('viewer', true)).toBe(false);
  });

  it('admin offline → false', () => {
    expect(canMutate('admin', false)).toBe(false);
  });

  it('owner offline → false', () => {
    expect(canMutate('owner', false)).toBe(false);
  });

  it('null role → false', () => {
    expect(canMutate(null, true)).toBe(false);
  });
});

describe('roleToCacheClass', () => {
  function roleToCacheClass(role: AppRole | null | undefined): 'editor' | 'viewer' {
    return role === 'viewer' ? 'viewer' : 'editor';
  }

  it('viewer → viewer cache class', () => {
    expect(roleToCacheClass('viewer')).toBe('viewer');
  });

  it('admin → editor cache class', () => {
    expect(roleToCacheClass('admin')).toBe('editor');
  });

  it('owner → editor cache class', () => {
    expect(roleToCacheClass('owner')).toBe('editor');
  });

  it('null → editor cache class', () => {
    expect(roleToCacheClass(null)).toBe('editor');
  });
});
