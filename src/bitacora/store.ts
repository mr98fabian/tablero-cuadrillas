/**
 * Estado de la app de la Bitácora (Zustand NUEVO, independiente del useStore del organigrama).
 * Toda escritura va primero a IndexedDB (repo) y luego se intenta sincronizar sin bloquear la UI.
 */
import { create } from 'zustand';
import { CABLES_REVISION } from '../data/cables-f301';
import { EQUIPO_POR_KEY } from '../data/f301';
import { checklistDe, nombreDe, seqKeyDe } from '../data/frentes-f301';
import { SECUENCIA_POR_KEY } from '../data/secuencias-f301';
import { cableProgress } from './core/cables';
import { buildSummary } from './core/compact';
import { dayOf, emptyDataset, newId, type Dataset, type OutboxItem } from './core/model';
import { latestRun, runProgress } from './core/sequence';
import { drain, singleFlight, type DrainResult } from './core/sync';
import { idbBackend } from './db/backend';
import { createRepo } from './db/repo';
import { browserNet } from './net';
import { mediaPath, type EntryRow, type EntryType, type Evento, type MediaMime } from './shared/protocol';

export const repo = createRepo(idbBackend());

export type Tab = 'plano' | 'bitacora' | 'historial' | 'ajustes';
export type Sheet =
  | null
  | { kind: 'equipo'; key: string }
  | { kind: 'zona'; key: string }
  | { kind: 'registrar'; tipo?: EntryType; zone?: string | null; equipment?: string | null }
  | { kind: 'resumen'; id: string }
  | { kind: 'dia'; day: string; highlight?: string };

export type Conn = 'desconocido' | 'en-linea' | 'sin-senal';

interface State {
  ready: boolean;
  data: Dataset;
  today: string;
  byName: string;
  deviceName: string;
  tab: Tab;
  sheet: Sheet;
  toast: string | null;
  conn: Conn;
  pending: number;
  rejected: OutboxItem[];
  lastSync: string | null;
  syncing: boolean;
  lastError: string | null;
  revoked: null | { wiped: boolean; pending: number };
  storage: { persisted: boolean | null; usage: number | null; quota: number | null };
  updateReady: null | (() => void);
  /** Destino de cada whip según el panel schedule (captura única, local al dispositivo). Clave `${equipo}:${orden}`. */
  circuitos: Record<string, string>;

  init(): Promise<void>;
  reload(): Promise<void>;
  go(tab: Tab): void;
  open(s: Sheet): void;
  say(msg: string | null): void;
  setNames(byName: string, deviceName: string): Promise<void>;
  addEntry(e: { tipo: EntryType; texto: string | null; chips?: string[]; zone?: string | null; equipment?: string | null; media?: { blob: Blob; mime: MediaMime; kind: 'foto' | 'audio'; ms?: number } }): Promise<string>;
  startRun(equipmentKey: string): Promise<void>;
  markStep(runId: string, orden: number, nota: string | null): Promise<void>;
  unmarkStep(runId: string, orden: number): Promise<void>;
  abortRun(runId: string): Promise<void>;
  startCableRun(equipmentKey: string): Promise<void>;
  toggleCable(runId: string, orden: number): Promise<void>;
  setCircuito(equipmentKey: string, orden: number, texto: string): Promise<void>;
  event(entidad: 'problema' | 'idea' | 'corrida', target: string, evento: Evento): Promise<void>;
  closeShift(): Promise<string>;
  syncNow(reason: string): Promise<DrainResult | null>;
  refreshStorage(): Promise<void>;
}

const nowIso = () => new Date().toISOString();
let syncTimer: ReturnType<typeof setTimeout> | null = null;

export const useFb = create<State>((set, get) => {
  const base = () => ({ by_name: get().byName || null, device_name: get().deviceName || null });

  async function safeWrite(fn: () => Promise<void>) {
    try {
      await fn();
    } catch (e) {
      const name = (e as DOMException)?.name;
      const msg = name === 'QuotaExceededError'
        ? 'El teléfono no tiene espacio para guardar esto. Libera espacio o sincroniza y vuelve a intentar.'
        : `No se pudo guardar: ${(e as Error).message}`;
      set({ toast: msg });
      throw e;
    }
    await get().reload();
    if (syncTimer) clearTimeout(syncTimer);
    syncTimer = setTimeout(() => void get().syncNow('escritura'), 1500); // con WiFi del sitio, sube solo al ratito
  }

  const runSync = singleFlight(async () => {
    set({ syncing: true });
    try {
      const r = await drain(repo, browserNet, { now: () => Date.now() });
      if (r.status === 'revoked') {
        const pend = await repo.pendingCount();
        if (pend === 0) {
          await repo.wipe(); // C10: outbox vacío → todo ya está en el servidor: se borra lo local
          set({ revoked: { wiped: true, pending: 0 }, data: emptyDataset() });
        } else {
          set({ revoked: { wiped: false, pending: pend } }); // con pendientes: avisar y NO borrar
        }
        return r;
      }
      set({
        conn: r.status === 'offline' ? 'sin-senal' : 'en-linea',
        lastError: r.error ?? null,
        ...(r.status === 'ok' ? { lastSync: nowIso() } : {}),
      });
      if (r.status === 'ok') await repo.setMeta('lastSync', nowIso());
      return r;
    } finally {
      await get().reload();
      set({ syncing: false });
    }
  });

  return {
    ready: false,
    data: emptyDataset(),
    today: dayOf(),
    byName: '',
    deviceName: '',
    tab: 'plano',
    sheet: null,
    toast: null,
    conn: 'desconocido',
    pending: 0,
    rejected: [],
    lastSync: null,
    syncing: false,
    lastError: null,
    revoked: null,
    storage: { persisted: null, usage: null, quota: null },
    updateReady: null,
    circuitos: {},

    async init() {
      const [byName, deviceName, lastSync, circuitos] = await Promise.all([
        repo.getMeta<string>('byName'), repo.getMeta<string>('deviceName'), repo.getMeta<string>('lastSync'),
        repo.getMeta<Record<string, string>>('circuitos'),
      ]);
      set({ byName: byName ?? '', deviceName: deviceName ?? '', lastSync: lastSync ?? null, circuitos: circuitos ?? {} });
      await get().reload();
      set({ ready: true });
      if (navigator.storage?.persist) {
        try { await navigator.storage.persist(); } catch { /* el navegador decide */ }
      }
      await get().refreshStorage();
    },

    async reload() {
      const [data, ob] = await Promise.all([repo.loadAll(), repo.outbox()]);
      set({ data, today: dayOf(), pending: ob.filter((i) => i.state === 'pending').length, rejected: ob.filter((i) => i.state === 'rejected') });
    },

    go: (tab) => set({ tab, sheet: null }),
    open: (sheet) => set({ sheet }),
    say: (toast) => set({ toast }),

    async setNames(byName, deviceName) {
      await repo.setMeta('byName', byName.trim().slice(0, 80));
      await repo.setMeta('deviceName', deviceName.trim().slice(0, 80));
      set({ byName: byName.trim().slice(0, 80), deviceName: deviceName.trim().slice(0, 80) });
    },

    async addEntry(e) {
      const id = newId();
      const created = nowIso();
      const eq = e.equipment ? EQUIPO_POR_KEY[e.equipment] : undefined;
      const row: EntryRow = {
        id, created_at: created, tipo: e.tipo, texto: e.texto?.trim() ? e.texto.trim() : null, transcripcion: null,
        chips: e.chips ?? [], zone_key: eq?.zone ?? e.zone ?? null, equipment_key: e.equipment ?? null,
        run_id: null, auto: false, client_day: dayOf(), ...base(),
      };
      let media: { row: object; blob: Blob } | undefined;
      if (e.media) {
        const mid = newId();
        media = {
          blob: e.media.blob,
          row: {
            id: mid, entry_id: id, kind: e.media.kind, mime: e.media.mime, storage_path: mediaPath(mid, e.media.mime, created),
            taken_at: created, bytes: e.media.blob.size, duration_ms: e.media.ms ?? null, device_name: get().deviceName || null, created_at: created,
          },
        };
      }
      await safeWrite(() => repo.addEntry(row, media));
      return id;
    },

    async startRun(equipmentKey) {
      const eq = EQUIPO_POR_KEY[equipmentKey]!;
      const seq = SECUENCIA_POR_KEY[eq.secuencia!]!;
      const t = nowIso();
      await safeWrite(() => repo.add('runs', {
        id: newId(), sequence_key: seq.key, equipment_key: equipmentKey, revision: seq.revision, started_at: t,
        lead_name: get().byName || null, finished_at: null, device_name: get().deviceName || null, created_at: t,
      }));
    },

    async markStep(runId, orden, nota) {
      const { data } = get();
      const run = data.runs.find((r) => r.id === runId)!;
      const seq = SECUENCIA_POR_KEY[run.sequence_key]!;
      const p = runProgress(seq, data.marks.filter((m) => m.run_id === runId));
      if (p.siguiente !== orden) { set({ toast: `Primero marca el paso ${p.siguiente}.` }); return; } // modo estricto
      const t = nowIso();
      await safeWrite(() => repo.add('marks', {
        id: newId(), run_id: runId, sequence_key: seq.key, revision: run.revision, orden, accion: 'marcar', done_at: t,
        nota: nota?.trim() ? nota.trim().slice(0, 1000) : null, created_at: t, ...base(),
      }));
      if (orden === seq.pasos.length) {
        const eq = EQUIPO_POR_KEY[run.equipment_key];
        await safeWrite(() => repo.add('events', { id: newId(), created_at: nowIso(), entidad: 'corrida', target_id: runId, evento: 'corrida_completada', nota: null, ...base() }));
        await safeWrite(() => repo.addEntry({
          id: newId(), created_at: nowIso(), tipo: 'hecho', texto: `Secuencia completada: ${eq?.corto ?? run.equipment_key} — ${seq.nombre}`,
          transcripcion: null, chips: [], zone_key: eq?.zone ?? null, equipment_key: run.equipment_key, run_id: runId, auto: true, client_day: dayOf(), ...base(),
        }));
        set({ toast: `✅ ${eq?.corto} listo — secuencia completada` });
      }
    },

    async unmarkStep(runId, orden) {
      const { data } = get();
      const run = data.runs.find((r) => r.id === runId)!;
      const seq = SECUENCIA_POR_KEY[run.sequence_key]!;
      const p = runProgress(seq, data.marks.filter((m) => m.run_id === runId));
      if (p.marcados.at(-1) !== orden) return;
      const t = nowIso();
      await safeWrite(() => repo.add('marks', {
        id: newId(), run_id: runId, sequence_key: seq.key, revision: run.revision, orden, accion: 'desmarcar', done_at: t, nota: 'Desmarcado (corrección)', created_at: t, ...base(),
      }));
    },

    async abortRun(runId) {
      const { data } = get();
      const run = data.runs.find((r) => r.id === runId)!;
      const seq = SECUENCIA_POR_KEY[run.sequence_key]!;
      const p = runProgress(seq, data.marks.filter((m) => m.run_id === runId));
      const eq = EQUIPO_POR_KEY[run.equipment_key];
      await safeWrite(() => repo.add('events', { id: newId(), created_at: nowIso(), entidad: 'corrida', target_id: runId, evento: 'corrida_abortada', nota: null, ...base() }));
      await safeWrite(() => repo.addEntry({
        id: newId(), created_at: nowIso(), tipo: 'problema', texto: `Secuencia ABORTADA: ${eq?.corto} — ${seq.nombre} con ${p.marcados.length} de ${p.total} pasos`,
        transcripcion: null, chips: ['Abortada'], zone_key: eq?.zone ?? null, equipment_key: run.equipment_key, run_id: runId, auto: true, client_day: dayOf(), ...base(),
      }));
    },

    async startCableRun(equipmentKey) {
      // Corrida de checklist: cables del RPP (`cables-rpp-a3`) o frente del equipo (`frente-<equipo>`).
      const seqKey = seqKeyDe(equipmentKey);
      if (!seqKey) return;
      const t = nowIso();
      await safeWrite(() => repo.add('runs', {
        id: newId(), sequence_key: seqKey, equipment_key: equipmentKey, revision: CABLES_REVISION, started_at: t,
        lead_name: get().byName || null, finished_at: null, device_name: get().deviceName || null, created_at: t,
      }));
    },

    async toggleCable(runId, orden) {
      const { data } = get();
      const run = data.runs.find((r) => r.id === runId);
      if (!run) return;
      const eq = EQUIPO_POR_KEY[run.equipment_key];
      const cables = seqKeyDe(run.equipment_key) === run.sequence_key ? checklistDe(run.equipment_key) : undefined;
      if (!cables || !cables.some((c) => c.orden === orden)) return;
      const p = cableProgress(cables, data.marks.filter((m) => m.run_id === runId));
      if (p.completa) return; // corrida cerrada: para corregir, se empieza una corrida nueva
      const desmarcar = p.porOrden.has(orden);
      const t = nowIso();
      await safeWrite(() => repo.add('marks', {
        id: newId(), run_id: runId, sequence_key: run.sequence_key, revision: run.revision, orden, accion: desmarcar ? 'desmarcar' : 'marcar',
        done_at: t, nota: desmarcar ? 'Desmarcado (corrección)' : null, created_at: t, ...base(),
      }));
      if (desmarcar) return;
      const after = cableProgress(cables, get().data.marks.filter((m) => m.run_id === runId));
      if (after.completa) {
        await safeWrite(() => repo.add('events', { id: newId(), created_at: nowIso(), entidad: 'corrida', target_id: runId, evento: 'corrida_completada', nota: null, ...base() }));
        await safeWrite(() => repo.addEntry({
          id: newId(), created_at: nowIso(), tipo: 'hecho', texto: `Secuencia completada: ${eq?.corto ?? run.equipment_key} — ${nombreDe(run.equipment_key)}`,
          transcripcion: null, chips: [], zone_key: eq?.zone ?? null, equipment_key: run.equipment_key, run_id: runId, auto: true, client_day: dayOf(), ...base(),
        }));
        set({ toast: `✅ ${eq?.corto ?? run.equipment_key} listo — ${eq?.cables ? 'cables completos' : `${nombreDe(run.equipment_key)} ${after.total}/${after.total}`}` });
      }
    },

    async setCircuito(equipmentKey, orden, texto) {
      const k = `${equipmentKey}:${orden}`;
      const next = { ...get().circuitos };
      const v = texto.trim().slice(0, 80);
      if (v) next[k] = v; else delete next[k];
      set({ circuitos: next });
      await repo.setMeta('circuitos', next);
    },

    async event(entidad, target, evento) {
      await safeWrite(() => repo.add('events', { id: newId(), created_at: nowIso(), entidad, target_id: target, evento, nota: null, ...base() }));
    },

    async closeShift() {
      const { data } = get();
      const today = dayOf();
      const version = data.summaries.filter((s) => s.day === today).length + 1;
      const r = buildSummary({ day: today, data, byName: get().byName || null, now: nowIso(), version });
      const id = newId();
      await safeWrite(() => repo.add('summaries', {
        id, day: r.day, version: r.version, generated_at: r.generated_at, by_name: r.by_name, secciones: r.secciones,
        texto: r.texto, entry_count: r.entry_count, device_name: get().deviceName || null, created_at: r.generated_at,
      }));
      return id;
    },

    async syncNow() {
      if (get().revoked) return null;
      return runSync();
    },

    async refreshStorage() {
      try {
        const [persisted, est] = await Promise.all([
          navigator.storage?.persisted?.() ?? Promise.resolve(null),
          navigator.storage?.estimate?.() ?? Promise.resolve(null),
        ]);
        set({ storage: { persisted: persisted ?? null, usage: est?.usage ?? null, quota: est?.quota ?? null } });
      } catch { /* sin Storage API */ }
    },
  };
});

/** Equipo → corrida vigente (para el panel). */
export function currentRun(data: Dataset, equipmentKey: string) {
  return latestRun(data.runs, equipmentKey);
}
