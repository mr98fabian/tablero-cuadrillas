import { create } from 'zustand';
import { makeSampleData } from './data/sampleData';
import { missingRequired } from './lib/alerts';
import { buildTree, firstSuper, headcount, lastName, parentKey, pathTo, superOf } from './lib/counts';
import { ensureRoot } from './lib/migrate';
import { tr, type Lang, type TKey } from './lib/i18n';
import * as repo from './lib/repository';
import { supabase } from './lib/supabase';
import type { DataRole } from './lib/supabase';
import { canEditRole } from './lib/permissions';
import { MassDeleteError, formatLoadError, formatSaveError, logSaveError } from './lib/saveError';
import { planSave } from './lib/syncPlan';
import { BENCH, ROOT, isCrew, uid, type Layers, type Person, type Role } from './lib/types';

interface Snapshot {
  people: Person[];
  draft: Person[] | null;
  isSample: boolean;
}

export interface Toast {
  id: number;
  text: string;
  undo: boolean;
  warn?: string;
}

export type Sheet =
  | null
  | { type: 'move'; id: string }
  | { type: 'add'; parentId?: string }
  | { type: 'import' }
  | { type: 'poster' }
  | { type: 'more' }
  | { type: 'draft' }
  | { type: 'search'; forMove?: boolean }
  | { type: 'users' };

export interface Confirm {
  title: string;
  body: string;
  ok: string;
  onOk: () => void;
  /** Al cancelar (botón o Escape). */
  onCancel?: () => void;
}

interface Settings {
  lang: Lang;
  theme: 'dark' | 'sun';
  layers: Layers;
  pinnedId: string | null;
  recents: string[];
  freq: Record<string, number>;
  isSample: boolean;
  checklist: { moved: boolean; added: boolean; printed: boolean; hidden: boolean };
  view: 'tree' | 'list';
  /** Orientación del árbol: v = arriba→abajo, h = izquierda→derecha. */
  orient: 'v' | 'h';
  /** Teléfono: última rama vista, para reabrir ahí (siempre a escala legible). */
  branch?: string | null;
}

interface State extends Settings {
  ready: boolean;
  people: Person[];
  draft: Person[] | null;
  undoStack: Snapshot[];
  toast: Toast | null;
  sheet: Sheet;
  confirm: Confirm | null;
  collapsed: string[];
  scopeId: string | null;
  focusId: string | null;
  selectedId: string | null;
  centerOn: { id: string; n: number } | null;
  saveState: 'saved' | 'saving' | 'error';
  /**
   * true SOLO tras cargar del servidor con éxito (personas + versión). Sin esto no se edita
   * ni se escribe nada: caché, borrador o estado vacío nunca autorizan cambios remotos.
   */
  hydrated: boolean;
  /** Versión del servidor sobre la que se abrió el borrador (null = sin borrador). */
  draftBase: number | null;

  /** Rol del usuario actual. */
  role: DataRole | null;
  /** Conexión a internet (reactivo). */
  online: boolean;
  /** Hora ISO del último cache exitoso (para banner offline). */
  cachedAt: string | null;
  /**
   * Error REAL de carga (el servidor respondió con código). null si cargó bien o si es solo
   * falta de red (eso es `online: false`). Nunca se disfraza de «Sin conexión».
   */
  loadError: string | null;

  init: (role?: DataRole | null) => Promise<void>;
  /** Reintenta la carga del servidor (banner de error / sin conexión). */
  retryLoad: () => Promise<boolean>;
  t: (key: TKey, params?: Record<string, string | number>) => string;
  set: (patch: Partial<State>) => void;
  select: (id: string | null) => void;
  reveal: (id: string) => void;
  setScope: (id: string | null) => void;
  toggleCollapsed: (id: string) => void;
  toggleLayer: (k: keyof Layers, single: boolean) => void;
  movePerson: (id: string, target: string) => void;
  addPeople: (names: string[], ctx: { parentId: string | null; role: Role; building: string }) => void;
  updatePerson: (id: string, patch: Partial<Person>) => void;
  deletePerson: (id: string) => void;
  replaceAll: (list: Person[], label: string, sample?: boolean) => void;
  appendAll: (list: Person[], label: string) => void;
  startDraft: () => void;
  applyDraft: () => void;
  discardDraft: () => void;
  undo: () => void;
  cancelConfirm: () => void;
}

export const PHONE = '(max-width: 640px)';
const isMobile = () => typeof window !== 'undefined' && window.matchMedia(PHONE).matches;


export const useStore = create<State>((set, get) => {
  const active = () => get().draft ?? get().people;
  const t: State['t'] = (key, params) => tr(get().lang, key, params);

  /** Guard: impide mutaciones si no es admin (único editor) online con datos del servidor. */
  const guardEdit = (): boolean => canEditRole(get().role, get().online) && get().hydrated;

  /** Toda acción reversible pasa por aquí: guarda foto, aplica y ofrece Deshacer. */
  const commit = (next: Person[], text: string, extra: Partial<State> = {}, warn?: string) => {
    const s = get();
    const snap: Snapshot = { people: s.people, draft: s.draft, isSample: s.isSample };
    set({
      undoStack: [...s.undoStack.slice(-49), snap],
      ...(s.draft ? { draft: next } : { people: next }),
      toast: { id: Date.now(), text, undo: true, warn },
      ...extra,
    });
  };

  let unsubRealtime: (() => void) | null = null;
  let unsubOnline: (() => void) | null = null;

  return {
    ready: false,
    people: [],
    draft: null,
    undoStack: [],
    toast: null,
    sheet: null,
    confirm: null,
    collapsed: [],
    scopeId: null,
    focusId: null,
    selectedId: null,
    centerOn: null,
    saveState: 'saved',
    hydrated: false,
    draftBase: null,
    role: null,
    online: typeof navigator !== 'undefined' ? navigator.onLine : true,
    cachedAt: null,
    loadError: null,
    lang: 'es',
    theme: 'dark',
    layers: { counts: true, alerts: false, building: false, certs: false },
    pinnedId: null,
    recents: [],
    freq: {},
    isSample: false,
    checklist: { moved: false, added: false, printed: false, hidden: false },
    view: 'tree',
    orient: 'v',

    t,
    set: (patch) => set(patch),

    init: async (role?: DataRole | null) => {
      // Al cambiar de rol/sesión no puede quedar nada del anterior en memoria (p. ej. datos de editor
      // con teléfonos visibles para un observador): se vacía todo y se vuelve a cargar.
      // Sin baseline ni hidratación: ningún guardado pendiente puede escribir con este estado vacío.
      cancelAutosave();
      repo.setBaseline(null);
      set({ ready: false, hydrated: false, people: [], draft: null, draftBase: null, undoStack: [], toast: null, sheet: null, confirm: null, selectedId: null, focusId: null, role: null });
      // Cargas independientes: si IndexedDB falla (modo privado) no se pierde la carga remota.
      const [lr, dr, sr] = await Promise.allSettled([repo.loadPeople(role), repo.loadDraft(), repo.loadSettings<Partial<Settings>>()]);
      const loadResult: repo.LoadResult | undefined = lr.status === 'fulfilled' ? lr.value : undefined;
      const stored: repo.StoredDraft | null | undefined = dr.status === 'fulfilled' ? dr.value : undefined;
      const settings: Partial<Settings> | undefined = sr.status === 'fulfilled' ? sr.value : undefined;
      if (lr.status === 'rejected') logSaveError('init', lr.reason);
      const loadError = loadResult?.error
        ? formatLoadError(loadResult.error)
        : lr.status === 'rejected' ? formatLoadError(lr.reason) : null;
      // Baseline SOLO desde una carga remota exitosa con versión (admin/owner).
      const hydrated = repo.adoptLoad(loadResult);
      const version = repo.getBaseline()?.version ?? null;
      // El borrador local es de editor (lleva teléfonos): solo el admin lo carga, y solo si se
      // abrió sobre ESTA versión del servidor. Uno viejo aplicado borraría lo que no contiene.
      let draft: Person[] | null = null;
      let draftStale = false;
      if (canEditRole(role, true) && hydrated && stored) {
        if (stored.baseVersion != null && stored.baseVersion === version) draft = stored.people;
        else draftStale = true;
      }
      const people = loadResult?.people;
      const loadedCachedAt = loadResult?.cachedAt ?? null;
      const first = !people;
      // Sin Supabase y sin datos locales: datos de ejemplo.
      const useSample = !supabase && first;
      const list = ensureRoot(people ?? (useSample ? makeSampleData() : []));
      if (!supabase) repo.setBaseline(null);
      const tree = buildTree(list);
      const params = new URLSearchParams(location.search);
      const want = params.get('rama');
      let scopeId: string | null = want && (want === BENCH || tree.byId.has(want)) ? want : null;
      const pinned = settings?.pinnedId && tree.byId.has(settings.pinnedId) ? settings.pinnedId : null;
      // Teléfono: abre en una rama (la última vista, la fijada o la del primer super), nunca en "Todos" encogido.
      if (!scopeId && isMobile()) {
        const last = settings?.branch && (settings.branch === BENCH || tree.byId.has(settings.branch)) ? settings.branch : null;
        const pinTop = pinned ? superOf(tree, pinned) : null;
        scopeId = last ?? pinTop ?? firstSuper(tree);
      }
      set({
        ...settings,
        pinnedId: pinned,
        people: list,
        draft,
        draftBase: draft ? version : null,
        // «Datos de ejemplo» es un flag local del dispositivo: con servidor solo vale si TODAS las
        // personas son del ejemplo. Antes, un flag viejo ofrecía «Borrar ejemplo» sobre datos reales.
        isSample: useSample ? true : Boolean(settings?.isSample) && looksLikeSample(list),
        scopeId,
        ready: true,
        hydrated,
        role: role ?? null,
        online: repo.isOnline,
        cachedAt: loadedCachedAt,
        loadError,
        ...(draftStale ? { toast: { id: Date.now(), text: t('draftStale'), undo: false } } : {}),
      });
      // Borrador viejo: se descarta también del dispositivo (ya avisado).
      if (draftStale) void repo.saveDraft(null, null).catch(() => undefined);

      // Desuscribir canal anterior antes de suscribir (evita duplicados al cambiar role)
      if (unsubRealtime) { unsubRealtime(); unsubRealtime = null; }

      // Realtime: suscribirse a cambios para recargar datos.
      if (supabase && role) {
        unsubRealtime = repo.subscribeRealtime(role, () => scheduleRefresh());
      }

      // Online listeners (una sola vez)
      if (!unsubOnline) {
        unsubOnline = repo.initOnlineListeners((online) => {
          useStore.setState({ online });
          // Al volver online, recargar datos
          if (online) scheduleRefresh();
        });
      }
    },

    // Sin hidratar no hay cambios locales que proteger: se fuerza. Hidratado: respeta pendientes.
    retryLoad: () => refreshFromServer(!get().hydrated),

    select: (id) => set({ selectedId: id, focusId: id }),

    /** Lleva la vista a una persona: abre lo colapsado, ajusta la rama visible y la centra. */
    reveal: (id) => {
      const s = get();
      const tree = buildTree(active());
      const p = tree.byId.get(id);
      if (!p) return;
      const path = pathTo(tree, id);
      const open = new Set(path.map((a) => a.id));
      let scopeId = s.scopeId;
      if (scopeId !== null) {
        const visible = scopeId === BENCH ? parentKey(tree.byId, path[0] ?? p) === BENCH : path.some((a) => a.id === scopeId) || id === scopeId;
        // En el teléfono se ven todas las ramas en carriles: no hace falta cambiar de rama, la cámara va a la persona.
        if (!visible && !isMobile()) scopeId = null;
      }
      set({
        collapsed: s.collapsed.filter((c) => !open.has(c) && c !== BENCH),
        scopeId,
        selectedId: id,
        focusId: id,
        view: 'tree',
        centerOn: { id, n: Date.now() },
      });
    },

    setScope: (id) => set({ scopeId: id, focusId: null }),

    toggleCollapsed: (id) => {
      const c = get().collapsed;
      set({ collapsed: c.includes(id) ? c.filter((x) => x !== id) : [...c, id] });
    },

    toggleLayer: (k, single) => {
      const cur = get().layers;
      const on = !cur[k];
      set({ layers: single && on ? { counts: false, alerts: false, building: false, certs: false, [k]: true } : { ...cur, [k]: on } });
    },

    movePerson: (id, target) => {
      if (!guardEdit()) return;
      const s = get();
      const list = active();
      const tree = buildTree(list);
      const p = tree.byId.get(id);
      if (!p || p.role === 'jefatura' || (p.role === 'super' && target === BENCH)) return;
      const dest = target === BENCH ? null : tree.byId.get(target);
      if (target !== BENCH && !dest) return;
      if ((target === BENCH ? BENCH : dest!.id) === parentKey(tree.byId, p)) return;
      const n = headcount(tree, id);
      const next = list.map((x) =>
        x.id === id ? { ...x, parentId: dest ? dest.id : null, building: dest && isCrew(x.role) && dest.building ? dest.building : x.building } : x,
      );
      const destName = dest ? (dest.vacant ? t('vacant') : lastName(dest.name)) : t('bench');
      const miss = dest ? missingRequired(p) : [];
      if (navigator.userActivation?.hasBeenActive ?? true) navigator.vibrate?.(30);
      commit(
        next,
        `${p.name} → ${destName}${n ? ` (${t('plusPeople', { n })})` : ''}`,
        {
          sheet: null,
          checklist: { ...s.checklist, moved: true },
          recents: dest ? [dest.id, ...s.recents.filter((r) => r !== dest.id)].slice(0, 3) : s.recents,
          freq: dest ? { ...s.freq, [dest.id]: (s.freq[dest.id] ?? 0) + 1 } : s.freq,
        },
        miss.length ? t('missingWarn', { name: p.name, certs: miss.join(', ') }) : undefined,
      );
    },

    addPeople: (names, ctx) => {
      if (!guardEdit()) return;
      const clean = names.map((n) => n.trim()).filter(Boolean);
      if (!clean.length) return;
      const created: Person[] = clean.map((name) => ({ id: uid(), name, role: ctx.role, parentId: ctx.parentId, building: ctx.building, certs: [] }));
      const s = get();
      commit([...active(), ...created], clean.length === 1 ? t('addedOne', { name: clean[0]! }) : t('addedMany', { n: clean.length }), {
        sheet: null,
        checklist: { ...s.checklist, added: true },
      });
      if (created.length === 1) get().reveal(created[0]!.id);
    },

    updatePerson: (id, patch) => {
      if (!guardEdit()) return;
      const list = active();
      const p = list.find((x) => x.id === id);
      if (!p) return;
      commit(
        list.map((x) => (x.id === id ? { ...x, ...patch } : x)),
        t('updated', { name: patch.name ?? p.name }),
      );
    },

    deletePerson: (id) => {
      if (!guardEdit()) return;
      const list = active();
      const p = list.find((x) => x.id === id);
      if (!p) return;
      commit(
        list.filter((x) => x.id !== id),
        t('deleted', { name: p.vacant ? t('vacant') : p.name }),
        { selectedId: null, focusId: null, scopeId: get().scopeId === id ? null : get().scopeId },
      );
    },

    replaceAll: (raw, label, sample = false) => {
      if (!guardEdit()) return;
      const list = ensureRoot(raw);
      const s = get();
      set({
        undoStack: [...s.undoStack.slice(-49), { people: s.people, draft: s.draft, isSample: s.isSample }],
        people: list,
        draft: null,
        isSample: sample,
        toast: { id: Date.now(), text: label, undo: true },
        sheet: null,
        selectedId: null,
        focusId: null,
        scopeId: isMobile() ? firstSuper(buildTree(list)) : null,
        collapsed: [],
      });
    },

    appendAll: (list, label) => {
      if (!guardEdit()) return;
      commit(ensureRoot([...active(), ...list]), label, { sheet: null });
    },

    startDraft: () => {
      if (!guardEdit()) return;
      const base = repo.getBaseline()?.version ?? null;
      if (base == null) return;
      set({ draft: get().people, draftBase: base, toast: { id: Date.now(), text: t('draftStarted'), undo: false } });
    },

    applyDraft: () => {
      if (!guardEdit()) return;
      const s = get();
      if (!s.draft) return;
      // El servidor cambió desde que se abrió el borrador: aplicarlo borraría/pisaría lo nuevo.
      if (s.draftBase == null || s.draftBase !== repo.getBaseline()?.version) {
        set({ sheet: null, toast: { id: Date.now(), text: t('draftOutdated'), undo: false } });
        return;
      }
      set({
        undoStack: [...s.undoStack.slice(-49), { people: s.people, draft: s.draft, isSample: s.isSample }],
        people: s.draft,
        draft: null,
        draftBase: null,
        sheet: null,
        toast: { id: Date.now(), text: t('draftApplied'), undo: true },
      });
    },

    discardDraft: () => {
      const s = get();
      if (!s.draft) return;
      set({
        undoStack: [...s.undoStack.slice(-49), { people: s.people, draft: s.draft, isSample: s.isSample }],
        draft: null,
        draftBase: null,
        sheet: null,
        toast: { id: Date.now(), text: t('draftDiscarded'), undo: true },
      });
    },

    undo: () => {
      if (!guardEdit()) return;
      const s = get();
      const snap = s.undoStack[s.undoStack.length - 1];
      if (!snap) return;
      set({
        undoStack: s.undoStack.slice(0, -1),
        people: snap.people,
        draft: snap.draft,
        isSample: snap.isSample,
        toast: { id: Date.now(), text: t('undone'), undo: false },
      });
    },

    cancelConfirm: () => {
      const c = get().confirm;
      set({ confirm: null });
      c?.onCancel?.();
    },
  };
});

/** ¿Todas las personas son de los datos de ejemplo (ids p<n>, p-root, v<n>)? */
export function looksLikeSample(list: Person[]): boolean {
  return list.length > 0 && list.every((p) => /^(p\d+|p-root|v\d+)$/.test(p.id));
}

export const useActive = () => useStore((s) => s.draft ?? s.people);
export const useT = () => {
  useStore((s) => s.lang);
  return useStore.getState().t;
};

/** Cuántas personas cambian de jefe (o entran/salen) entre lo aplicado y el borrador. */
export function draftChanges(people: Person[], draft: Person[]): number {
  const before = new Map(people.map((p) => [p.id, p]));
  let n = 0;
  for (const p of draft) {
    const b = before.get(p.id);
    if (!b || b.parentId !== p.parentId || b.role !== p.role || b.name !== p.name) n++;
    before.delete(p.id);
  }
  return n + before.size;
}

// ─── Guardado automático ─────────────────────────────────────────────────────
// Settings y borrador: en el dispositivo. Personas: RPC transaccional save_people (repository).
// Nunca marca «Guardado» si algo falló; el baseline solo avanza tras éxito completo.

let timer: ReturnType<typeof setTimeout> | undefined;
/** Hubo un fallo de guardado y aún no hubo un guardado real exitoso: el indicador sigue en error. */
let lastSaveFailed = false;
function cancelAutosave() {
  clearTimeout(timer);
  timer = undefined;
  lastSaveFailed = false;
}
function settledState(): State['saveState'] {
  return lastSaveFailed ? 'error' : hasPendingChanges() ? 'saving' : 'saved';
}

/** ¿Hay cambios locales sin confirmar por el servidor? */
function hasPendingChanges(): boolean {
  const s = useStore.getState();
  if (!s.hydrated) return false;
  return planSave(repo.getBaseline(), s.people).kind !== 'noop';
}

/**
 * Recarga desde el servidor (realtime / volver online / tras error). Solo adopta datos REMOTOS
 * (nunca caché) y nunca pisa cambios locales pendientes ni un guardado en curso: si el servidor
 * cambió, el próximo guardado recibe conflicto de versión (40001) y entonces se recarga.
 */
let refreshTimer: ReturnType<typeof setTimeout> | undefined;
function scheduleRefresh(force = false) {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => void refreshFromServer(force), 300);
}
async function refreshFromServer(force = false): Promise<boolean> {
  const role = useStore.getState().role;
  if (!role) return false;
  if (!force && (repo.isSaving() || hasPendingChanges())) return false;
  const result = await repo.loadPeople(role);
  const s = useStore.getState();
  if (s.role !== role) return false; // cambió la sesión mientras cargaba
  if (!result) {
    useStore.setState({ online: repo.isOnline });
    return false;
  }
  if (result.error) {
    // Error real del servidor: se informa; lo que hay en pantalla NO se reemplaza ni se borra.
    useStore.setState({ online: repo.isOnline, loadError: formatLoadError(result.error) });
    return false;
  }
  if (!force && (repo.isSaving() || hasPendingChanges())) return false;
  const isEditor = canEditRole(role, true);
  if (isEditor) {
    // Admin: solo datos remotos con versión. Una caché nunca reemplaza el tablero ni el baseline.
    if (!repo.adoptLoad(result)) {
      useStore.setState({ online: repo.isOnline, cachedAt: result.cachedAt });
      return false;
    }
    // Las fotos de deshacer son de otra versión: restaurarlas podría borrar lo que llegó del servidor.
    const changed = planSave({ version: 0, people: s.people }, result.people).kind !== 'noop';
    useStore.setState({ people: result.people, cachedAt: result.cachedAt, hydrated: true, online: repo.isOnline, loadError: null, ...(changed ? { undoStack: [] } : {}) });
    return true;
  }
  repo.adoptLoad(result);
  useStore.setState({ people: result.people, cachedAt: result.cachedAt, hydrated: result.fromRemote, online: repo.isOnline, ...(result.fromRemote ? { loadError: null } : {}) });
  return true;
}

async function persistPeople(confirmDeletes?: number): Promise<void> {
  const x = useStore.getState();
  // Sin hidratación remota el admin no puede editar: no hay nada legítimo que escribir.
  if (x.role !== 'admin' || !x.hydrated) return;
  const out = await repo.savePeople(x.people, x.role, { confirmDeletes });
  if (out === 'saved') lastSaveFailed = false;
}

function onSaveError(err: unknown) {
  if (err instanceof MassDeleteError) {
    // Borrado masivo: el autosave NO lo ejecuta. Confirmación explícita con el número exacto.
    const n = err.count;
    const st = useStore.getState();
    useStore.setState({
      saveState: 'error',
      confirm: {
        title: st.t('massDeleteTitle', { n }),
        body: st.t('massDeleteBody', { n, total: err.total }),
        ok: st.t('massDeleteOk', { n }),
        onOk: () => {
          useStore.setState({ saveState: 'saving' });
          persistPeople(n).then(
            () => useStore.setState({ saveState: settledState() }),
            (e) => onSaveError(e),
          );
        },
        // Cancelar = no borrar nada: se restaura el tablero desde el servidor.
        onCancel: () => {
          void refreshFromServer(true).then((ok) =>
            useStore.setState({
              saveState: ok && !lastSaveFailed ? 'saved' : 'error',
              toast: { id: Date.now(), text: useStore.getState().t(ok ? 'massDeleteCancelled' : 'massDeleteCancelledOffline'), undo: false },
            }),
          );
        },
      },
    });
    return;
  }
  logSaveError('save', err);
  lastSaveFailed = true;
  useStore.setState({
    saveState: 'error',
    toast: { id: Date.now(), text: formatSaveError(err), undo: false },
  });
  // Recargar del servidor para revertir el estado local divergente (solo si llega del servidor;
  // si no, se conserva lo local, el baseline NO avanza y el estado sigue en error).
  void refreshFromServer(true).catch(() => undefined);
}

useStore.subscribe((s, prev) => {
  if (!s.ready) return;
  const dataChanged = s.people !== prev.people || s.draft !== prev.draft;
  const settingsChanged =
    s.lang !== prev.lang || s.theme !== prev.theme || s.layers !== prev.layers || s.pinnedId !== prev.pinnedId || s.recents !== prev.recents ||
    s.freq !== prev.freq || s.isSample !== prev.isSample || s.checklist !== prev.checklist || s.view !== prev.view || s.orient !== prev.orient || s.scopeId !== prev.scopeId || !prev.ready;
  if (!dataChanged && !settingsChanged) return;
  if (dataChanged && s.hydrated && s.saveState === 'saved') useStore.setState({ saveState: 'saving' });
  clearTimeout(timer);
  timer = setTimeout(async () => {
    const x = useStore.getState();
    if (!x.ready) return;
    // Servidor y dispositivo por separado: un fallo de IndexedDB no tapa el resultado del servidor.
    const [people, draft] = await Promise.allSettled([
      persistPeople(),
      // El borrador es solo del editor y solo con datos del servidor (si no, se borraría el guardado)
      x.role === 'admin' && x.hydrated ? repo.saveDraft(x.draft, x.draftBase) : Promise.resolve(),
      // Preferencias de vista: best effort.
      repo.saveSettings({
        lang: x.lang, theme: x.theme, layers: x.layers, pinnedId: x.pinnedId, recents: x.recents, freq: x.freq,
        isSample: x.isSample, checklist: x.checklist, view: x.view, orient: x.orient, branch: isMobile() ? x.scopeId : x.branch,
      }).catch((e) => logSaveError('settings', e)),
    ]);
    if (people.status === 'rejected') {
      onSaveError(people.reason);
      return;
    }
    if (draft.status === 'rejected') {
      logSaveError('draft', draft.reason);
      if (x.draft) useStore.setState({ toast: { id: Date.now(), text: `${formatSaveError(draft.reason)} (borrador en este dispositivo)`, undo: false } });
    }
    // «Guardado» solo si el servidor confirmó todo lo pendiente y no quedó un fallo sin resolver.
    useStore.setState({ saveState: settledState() });
  }, 200);
});

export { ROOT };
