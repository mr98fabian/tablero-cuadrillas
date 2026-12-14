/**
 * Teléfono: ocultar opciones al desplazar + ficha/formulario a pantalla completa.
 * Lógica pura (umbral, bloqueos, viewport visible) y revisión estática de la UI.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import { HIDE_THRESHOLD_PX, hideBlocked, moved, shouldHide, shouldHideOnScroll, visibleBox, type HideBlockers } from '../src/lib/chromeAutoHide';
import { tr } from '../src/lib/i18n';

const free: HideBlockers = { sheet: false, confirm: false, panel: false, dragging: false, empty: false };
const go = (over: Partial<Parameters<typeof shouldHide>[0]> = {}) =>
  shouldHide({ mobile: true, userGesture: true, distance: 100, blockers: free, ...over });

describe('ocultar opciones al panear el árbol', () => {
  it('oculta tras un paneo real del usuario', () => {
    expect(go()).toBe(true);
  });
  it('un toque o temblor (bajo el umbral) NO oculta', () => {
    expect(go({ distance: 0 })).toBe(false);
    expect(go({ distance: HIDE_THRESHOLD_PX - 1 })).toBe(false);
    expect(go({ distance: HIDE_THRESHOLD_PX })).toBe(true);
    expect(moved({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5);
  });
  it('movimientos del programa (Ver todo, centrar al tocar a alguien) NO ocultan', () => {
    expect(go({ userGesture: false })).toBe(false);
  });
  it('en PC nunca oculta', () => {
    expect(go({ mobile: false })).toBe(false);
  });
  it('no oculta con hoja, diálogo, ficha abierta, arrastrando tarjeta ni lista vacía', () => {
    for (const k of Object.keys(free) as (keyof HideBlockers)[]) {
      const b = { ...free, [k]: true };
      expect(hideBlocked(b)).toBe(true);
      expect(go({ blockers: b })).toBe(false);
    }
    expect(hideBlocked(free)).toBe(false);
  });
});

describe('ocultar opciones al bajar por la lista', () => {
  it('oculta al bajar más del umbral lejos del tope', () => {
    expect(shouldHideOnScroll(100, 100 + HIDE_THRESHOLD_PX)).toBe(true);
  });
  it('no oculta en el tope de la lista ni con un desplazamiento mínimo', () => {
    expect(shouldHideOnScroll(0, HIDE_THRESHOLD_PX)).toBe(false);
    expect(shouldHideOnScroll(200, 210)).toBe(false);
  });
  it('subir no oculta', () => {
    expect(shouldHideOnScroll(300, 200)).toBe(false);
  });
});

describe('pantalla completa sigue al área visible (teclado)', () => {
  it('usa el visual viewport cuando existe (teclado abierto)', () => {
    expect(visibleBox({ height: 420.4, offsetTop: 120.6 }, 844)).toEqual({ height: 420, top: 121 });
  });
  it('sin visual viewport usa el alto de la ventana', () => {
    expect(visibleBox(null, 844)).toEqual({ height: 844, top: 0 });
    expect(visibleBox({ height: 0, offsetTop: 0 }, 700)).toEqual({ height: 700, top: 0 });
  });
  it('nunca da desplazamiento negativo (rebote de iOS)', () => {
    expect(visibleBox({ height: 800, offsetTop: -30 }, 844).top).toBe(0);
  });
});

describe('UI: revisión estática', () => {
  const src = (f: string) => readFileSync(join(__dirname, '..', 'src', f), 'utf8');
  const app = src('App.tsx');
  const css = src('styles.css');

  it('errores de carga y borrador quedan FUERA de lo que se oculta', () => {
    const shell = app.slice(app.indexOf("<div className={'app'"));
    const folds = [...shell.matchAll(/<Fold[\s\S]*?<\/Fold>/g)].map((m) => m[0]).join('\n');
    expect(folds).not.toContain('LoadBanner');
    expect(folds).not.toContain('DraftBanner');
    expect(shell).toContain('<LoadBanner />');
    expect(shell).toContain('<DraftBanner />');
  });
  it('el botón flotante muestra el estado de guardado y no aparece con hoja/diálogo/ficha', () => {
    const fab = src('components/ChromeHide.tsx');
    expect(fab).toMatch(/saveState/);
    expect(fab).toMatch(/saveErrorShort/);
    expect(fab).toMatch(/!!s\.sheet \|\| !!s\.confirm \|\| !!s\.selectedId/);
    expect(fab).toMatch(/inert=/);
  });
  it('lo oculto es inerte en PC: envolturas display: contents, sin pie ni botón flotante', () => {
    expect(css).toMatch(/\.chrome-fold, \.chrome-fold-in \{ display: contents; \}/);
    expect(css).toMatch(/\.panel-foot, \.chrome-fab \{ display: none; \}/);
  });
  it('ficha y formulario de agregar a pantalla completa en teléfono, con alto visible y safe-area', () => {
    const phone = css.slice(css.indexOf('@media (max-width: 640px)'));
    expect(phone).toMatch(/\.panel \{[^}]*height: var\(--vvh, 100dvh\)/);
    expect(phone).toMatch(/\.panel-foot \{[^}]*safe-area-inset-bottom/);
    expect(phone).toMatch(/\.sheet\.full \{[^}]*height: 100%/);
    expect(src('components/AddSheet.tsx')).toMatch(/<Sheet\s+full/);
    expect(src('components/PersonPanel.tsx')).toMatch(/className="panel-foot"/);
  });
  it('el botón flotante mide al menos 48px', () => {
    const m = css.match(/\.chrome-fab \{[^}]*min-height: (\d+)px/);
    expect(Number(m?.[1])).toBeGreaterThanOrEqual(48);
  });
  it('textos nuevos en español e inglés', () => {
    for (const k of ['showOptions', 'optionsShort', 'doneEditing'] as const) {
      const es = tr('es', k);
      const en = tr('en', k);
      expect(es && en && es !== k && en !== k).toBeTruthy();
    }
    expect(tr('es', 'showOptions')).toBe('Mostrar opciones');
    expect(tr('en', 'showOptions')).toBe('Show options');
  });
});
