/**
 * Herramientas MCP de CuadrillaOS (nombres y textos en español).
 * Lectura: cualquier token activo con scope `read`. Escritura: SOLO perfil admin activo con scope `write`.
 * Reutiliza la lógica de la app (árbol, conteos, alertas, búsqueda) desde src/lib.
 * Nada aquí crea/edita tokens, cuentas, perfiles ni roles de usuario; nada toca phone ni certs.
 */
import { randomUUID } from 'node:crypto';
import { computeAlerts, type Alert } from '../../src/lib/alerts.js';
import { buildTree, descendants, headcount, inBench, kidsOf, parentKey, pathTo, ratio, type Tree } from '../../src/lib/counts.js';
import { norm, routeOf, search } from '../../src/lib/search.js';
import { BENCH, PARENT_ROLE, ROLES, ROOT, isCrew, type Person, type Role } from '../../src/lib/types.js';
import { checkConfirmCode, makeConfirmCode } from './confirm.js';
import type { McpDb, PersonRecord, PersonValues } from './db.js';
import { recordToPerson, scrubOut } from './safe.js';

// ─── Tipos ───────────────────────────────────────────────────────────────────

export interface Caller {
  tokenId: string;
  userId: string;
  rol: string;
  canRead: boolean;
  canWrite: boolean;
}

export interface ToolCtx {
  db: McpDb;
  caller: Caller;
  confirmKey: Buffer;
  now: number;
}

export interface ToolResult {
  text: string;
  isError?: boolean;
}

type Args = Record<string, unknown>;

interface ToolDef {
  name: string;
  title: string;
  description: string;
  kind: 'read' | 'write';
  inputSchema: Record<string, unknown>;
  annotations?: Record<string, boolean>;
  run(args: Args, ctx: ToolCtx): Promise<ToolResult>;
}

/** Error de uso (argumentos, reglas): se devuelve tal cual al asistente, sin detalles internos. */
export class ToolError extends Error {}

export const MAX_LIST = 50;
export const MAX_TEXT = 60_000;

// ─── Validación estricta de argumentos ───────────────────────────────────────

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
// eslint-disable-next-line no-control-regex
const CTRL_RE = /[\u0000-\u001f\u007f]/;

type Check = (v: unknown, key: string) => unknown;

const textArg = (max: number, opts: { allowEmpty?: boolean } = {}): Check => (v, key) => {
  if (typeof v !== 'string') throw new ToolError(`«${key}» debe ser texto.`);
  const s = v.trim().replace(/\s+/g, ' ');
  if (CTRL_RE.test(v.replace(/[\t\n\r]/g, ' '))) throw new ToolError(`«${key}» tiene caracteres no válidos.`);
  if (!s && !opts.allowEmpty) throw new ToolError(`«${key}» no puede estar vacío.`);
  if (s.length > max) throw new ToolError(`«${key}» es demasiado largo (máximo ${max}).`);
  return s;
};
const idArg: Check = (v, key) => {
  if (typeof v !== 'string' || !ID_RE.test(v)) throw new ToolError(`«${key}» no es un id válido.`);
  return v;
};
const intArg = (min: number, max: number): Check => (v, key) => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max)
    throw new ToolError(`«${key}» debe ser un número entero entre ${min} y ${max}.`);
  return v;
};
const enumArg = (vals: readonly string[]): Check => (v, key) => {
  if (typeof v !== 'string' || !vals.includes(v)) throw new ToolError(`«${key}» debe ser uno de: ${vals.join(', ')}.`);
  return v;
};
const boolArg: Check = (v, key) => {
  if (typeof v !== 'boolean') throw new ToolError(`«${key}» debe ser true o false.`);
  return v;
};
const codeArg: Check = (v, key) => {
  if (typeof v !== 'string' || v.length > 40) throw new ToolError(`«${key}» no es válido.`);
  return v;
};

function parseArgs(raw: Args, spec: Record<string, Check>, required: string[] = []): Args {
  for (const k of Object.keys(raw)) if (!(k in spec)) throw new ToolError(`Argumento no permitido: «${k.slice(0, 40)}».`);
  const out: Args = {};
  for (const [k, check] of Object.entries(spec)) {
    if (raw[k] === undefined || raw[k] === null) {
      if (required.includes(k)) throw new ToolError(`Falta «${k}».`);
      continue;
    }
    out[k] = check(raw[k], k);
  }
  return out;
}

// ─── Datos y presentación ────────────────────────────────────────────────────

interface Data {
  people: Person[];
  tree: Tree;
  versions: Map<string, string | null>;
}

async function load(db: McpDb): Promise<Data> {
  const rows: PersonRecord[] = await db.listPeople();
  const people = rows.map(recordToPerson);
  return { people, tree: buildTree(people), versions: new Map(rows.map((r) => [String(r.id), r.updated_at ?? null])) };
}

const ROLE_ES: Record<Role, string> = {
  jefatura: 'Jefatura', super: 'Super', gf: 'General Foreman', foreman: 'Foreman', journeyman: 'Journeyman', apprentice: 'Aprendiz',
};
const ADDABLE_ROLES = ROLES.filter((r) => r !== 'jefatura');

const displayName = (p: Person) => (p.vacant ? 'Vacante' : p.name);

function bossOf(t: Tree, p: Person): Person | null {
  const k = parentKey(t.byId, p);
  return k === ROOT || k === BENCH ? null : t.byId.get(k) ?? null;
}

function card(t: Tree, p: Person) {
  const boss = bossOf(t, p);
  const benched = p.role !== 'jefatura' && inBench(t, p);
  return {
    id: p.id,
    nombre: displayName(p),
    ...(p.nickname && !p.vacant ? { apodo: p.nickname } : {}),
    rol: ROLE_ES[p.role],
    ...(p.title ? { titulo: p.title } : {}),
    edificio: p.building || '—',
    reporta_a: boss ? displayName(boss) : p.role === 'jefatura' ? '—' : 'Sin asignar',
    ruta: routeOf(t, p) || (benched ? 'Sin asignar' : '—'),
    ...(p.vacant ? { vacante: true } : {}),
  };
}

function detail(t: Tree, p: Person) {
  const r = ratio(t, p.id);
  return {
    ...card(t, p),
    personas_debajo: headcount(t, p.id),
    ...(p.role === 'foreman' ? { cuadrilla: { journeymen: r.jm, aprendices: r.apr } } : {}),
    ...(p.role === 'foreman'
      ? { circuitos: { asignados: p.circuitsAssigned ?? 0, terminados: p.circuitsDone ?? 0 } }
      : {}),
    certificaciones: p.certs.map((c) => ({ tipo: c.type, vence: c.expires ?? 'no vence' })),
  };
}

function capList<T>(list: T[], max = MAX_LIST) {
  return { total: list.length, mostrados: Math.min(list.length, max), lista: list.slice(0, max) };
}

/** Toda salida de herramienta pasa por scrubOut (sin claves de teléfono ni objetos de badge). */
const out = (title: string, data: unknown): ToolResult => ({ text: `${title}\n${JSON.stringify(scrubOut(data), null, 2)}` });

function alertText(a: Alert): string {
  switch (a.kind) {
    case 'span': return `Cuadrilla de ${a.n} personas (lo ideal es 6–10)`;
    case 'certExpired': return `${a.cert} vencida hace ${a.days} días`;
    case 'certSoon': return `${a.cert} vence en ${a.days} días`;
    case 'noCpr': return 'Nadie con CPR vigente en la cuadrilla';
    case 'noForeman': return `Cuadrilla de ${a.n} sin foreman (puesto vacante)`;
    case 'behind': return `Avance de circuitos ${a.n}% (menos del 50 %)`;
    case 'missingReq': return `Le falta ${a.cert}`;
  }
}

/** Alertas reutilizando la lógica de la app, SIN alerta de badge (los datos ya vienen sin badges). */
function safeAlerts(t: Tree, now: number): Alert[] {
  return computeAlerts(t, now, false).filter((a) => !(a.cert && /badge|gafete/i.test(a.cert)));
}

function mustGet(d: Data, id: string, what = 'persona'): Person {
  const p = d.tree.byId.get(id);
  if (!p) throw new ToolError(`No encontré ninguna ${what} con id «${id}». Usa buscar_persona para obtener el id.`);
  return p;
}

/** Acepta id o nombre/apodo; con varias coincidencias pide elegir. */
function resolveRef(d: Data, ref: string, role?: Role): Person {
  const byId = d.tree.byId.get(ref);
  if (byId && (!role || byId.role === role)) return byId;
  const q = norm(ref);
  const pool = [...d.tree.byId.values()].filter((p) => (!role || p.role === role) && !p.vacant);
  let found = pool.filter((p) => norm(p.name) === q || (p.nickname && norm(p.nickname) === q));
  if (!found.length) {
    const ids = new Set(search(d.tree, ref).hits.map((h) => h.person.id));
    found = pool.filter((p) => ids.has(p.id));
  }
  if (found.length === 1) return found[0]!;
  if (!found.length) throw new ToolError(`No encontré a «${ref}»${role ? ` como ${ROLE_ES[role]}` : ''}.`);
  throw new ToolError(
    `Hay varias coincidencias para «${ref}». Pregunta cuál y usa su id:\n` +
      JSON.stringify(scrubOut(found.slice(0, 10).map((p) => card(d.tree, p))), null, 2),
  );
}

// ─── Herramientas de lectura ─────────────────────────────────────────────────

const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

const READ_TOOLS: ToolDef[] = [
  {
    name: 'resumen_organigrama',
    title: 'Resumen del organigrama',
    kind: 'read',
    description: 'Da un resumen general: cuántas personas hay, por puesto, vacantes, gente sin asignar, edificios, supers y alertas. Sin teléfonos ni badges.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    async run(args, ctx) {
      parseArgs(args, {});
      const d = await load(ctx.db);
      const t = d.tree;
      const real = d.people.filter((p) => !p.vacant);
      const porRol = Object.fromEntries(ROLES.map((r) => [ROLE_ES[r], real.filter((p) => p.role === r).length]));
      const sinAsignar = real.filter((p) => p.role !== 'jefatura' && inBench(t, p)).length;
      const edif = new Map<string, number>();
      for (const p of real) if (p.building) edif.set(p.building, (edif.get(p.building) ?? 0) + 1);
      const supers = real
        .filter((p) => p.role === 'super')
        .map((s) => {
          const below = descendants(t, s.id);
          return {
            id: s.id,
            nombre: s.name,
            gfs: below.filter((x) => x.role === 'gf' && !x.vacant).length,
            foremen: below.filter((x) => x.role === 'foreman' && !x.vacant).length,
            personas: headcount(t, s.id),
          };
        });
      const al = safeAlerts(t, ctx.now);
      return out('Resumen del organigrama', {
        personas: real.length,
        vacantes: d.people.filter((p) => p.vacant).length,
        por_puesto: porRol,
        sin_asignar: sinAsignar,
        edificios: [...edif.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([e, n]) => ({ edificio: e, personas: n })),
        supers: supers.slice(0, MAX_LIST),
        alertas: { criticas: al.filter((a) => a.level === 'crit').length, avisos: al.filter((a) => a.level === 'warn').length },
      });
    },
  },
  {
    name: 'buscar_persona',
    title: 'Buscar persona',
    kind: 'read',
    description: 'Busca personas por nombre, apodo, foreman, edificio o certificación (tolera acentos y errores pequeños). Devuelve id, puesto, edificio y a quién reporta. Úsala para obtener el id antes de cualquier cambio.',
    inputSchema: {
      type: 'object',
      properties: {
        texto: { type: 'string', minLength: 1, maxLength: 80, description: 'Lo que se busca, p. ej. «Juan Pérez» o «edificio B».' },
        limite: { type: 'integer', minimum: 1, maximum: 12, description: 'Máximo de resultados (por defecto 8).' },
      },
      required: ['texto'],
      additionalProperties: false,
    },
    async run(args, ctx) {
      const a = parseArgs(args, { texto: textArg(80), limite: intArg(1, 12) }, ['texto']);
      const d = await load(ctx.db);
      const { hits, suggestion } = search(d.tree, a.texto as string);
      const lim = (a.limite as number | undefined) ?? 8;
      return out(`Resultados para «${a.texto}»`, {
        encontrados: hits.length,
        ...(suggestion ? { quizas_quisiste_decir: suggestion } : {}),
        resultados: hits.slice(0, lim).map((h) => card(d.tree, h.person)),
      });
    },
  },
  {
    name: 'ver_persona',
    title: 'Ver persona',
    kind: 'read',
    description: 'Muestra la ficha de una persona por id: puesto, edificio, a quién reporta, cuántos tiene debajo y certificaciones (sin teléfono ni badge).',
    inputSchema: {
      type: 'object',
      properties: { persona_id: { type: 'string', maxLength: 64, description: 'Id de la persona (de buscar_persona).' } },
      required: ['persona_id'],
      additionalProperties: false,
    },
    async run(args, ctx) {
      const a = parseArgs(args, { persona_id: idArg }, ['persona_id']);
      const d = await load(ctx.db);
      const p = mustGet(d, a.persona_id as string);
      return out('Ficha', detail(d.tree, p));
    },
  },
  {
    name: 'ver_cuadrilla',
    title: 'Ver cuadrilla de un foreman',
    kind: 'read',
    description: 'Muestra la cuadrilla de un foreman (por id o por nombre): integrantes, journeymen/aprendices, circuitos y alertas de la cuadrilla.',
    inputSchema: {
      type: 'object',
      properties: { foreman: { type: 'string', minLength: 1, maxLength: 80, description: 'Id o nombre del foreman.' } },
      required: ['foreman'],
      additionalProperties: false,
    },
    async run(args, ctx) {
      const a = parseArgs(args, { foreman: textArg(80) }, ['foreman']);
      const d = await load(ctx.db);
      const f = resolveRef(d, a.foreman as string, 'foreman');
      const crew = kidsOf(d.tree, f.id);
      const r = ratio(d.tree, f.id);
      const ids = new Set([f.id, ...crew.map((c) => c.id)]);
      const al = safeAlerts(d.tree, ctx.now).filter((x) => ids.has(x.personId));
      return out(`Cuadrilla de ${displayName(f)}`, {
        foreman: card(d.tree, f),
        personas: crew.filter((c) => !c.vacant).length,
        journeymen: r.jm,
        aprendices: r.apr,
        vacantes: crew.filter((c) => c.vacant).length,
        circuitos: { asignados: f.circuitsAssigned ?? 0, terminados: f.circuitsDone ?? 0 },
        integrantes: capList(crew.map((c) => ({ id: c.id, nombre: displayName(c), rol: ROLE_ES[c.role], edificio: c.building || '—', ...(c.vacant ? { vacante: true } : {}) }))),
        alertas: al.slice(0, MAX_LIST).map((x) => ({ persona: displayName(d.tree.byId.get(x.personId)!), nivel: x.level === 'crit' ? 'crítica' : 'aviso', detalle: alertText(x) })),
      });
    },
  },
  {
    name: 'ver_edificio',
    title: 'Ver edificio',
    kind: 'read',
    description: 'Muestra quién trabaja en un edificio, agrupado por puesto, con totales.',
    inputSchema: {
      type: 'object',
      properties: { edificio: { type: 'string', minLength: 1, maxLength: 40, description: 'Nombre o letra del edificio, p. ej. «B».' } },
      required: ['edificio'],
      additionalProperties: false,
    },
    async run(args, ctx) {
      const a = parseArgs(args, { edificio: textArg(40) }, ['edificio']);
      const d = await load(ctx.db);
      const q = norm(a.edificio as string).replace(/^edificio\s+/, '');
      const here = d.people.filter((p) => !p.vacant && norm(p.building) === q);
      if (!here.length) {
        const all = [...new Set(d.people.map((p) => p.building).filter(Boolean))].sort();
        throw new ToolError(`No hay nadie en el edificio «${a.edificio}». Edificios existentes: ${all.slice(0, 40).join(', ') || 'ninguno'}.`);
      }
      const porRol = Object.fromEntries(ROLES.map((r) => [ROLE_ES[r], here.filter((p) => p.role === r).length]).filter(([, n]) => n));
      return out(`Edificio ${here[0]!.building}`, {
        personas: here.length,
        por_puesto: porRol,
        foremen: here.filter((p) => p.role === 'foreman').map((f) => ({ id: f.id, nombre: f.name, cuadrilla: kidsOf(d.tree, f.id).filter((c) => !c.vacant).length })),
        lista: capList(here.map((p) => card(d.tree, p))),
      });
    },
  },
  {
    name: 'conteos',
    title: 'Conteos',
    kind: 'read',
    description: 'Cuenta personas por puesto, en todo el organigrama o debajo de una persona (por id). Incluye journeymen vs aprendices.',
    inputSchema: {
      type: 'object',
      properties: { persona_id: { type: 'string', maxLength: 64, description: 'Opcional: contar solo debajo de esta persona.' } },
      additionalProperties: false,
    },
    async run(args, ctx) {
      const a = parseArgs(args, { persona_id: idArg });
      const d = await load(ctx.db);
      const base = a.persona_id ? mustGet(d, a.persona_id as string) : null;
      const pool = (base ? descendants(d.tree, base.id) : d.people).filter((p) => !p.vacant);
      const vac = (base ? descendants(d.tree, base.id) : d.people).filter((p) => p.vacant).length;
      return out(base ? `Conteos debajo de ${displayName(base)}` : 'Conteos de todo el organigrama', {
        personas: pool.length,
        vacantes: vac,
        por_puesto: Object.fromEntries(ROLES.map((r) => [ROLE_ES[r], pool.filter((p) => p.role === r).length])),
        journeymen_vs_aprendices: `${pool.filter((p) => p.role === 'journeyman').length}:${pool.filter((p) => p.role === 'apprentice').length}`,
      });
    },
  },
  {
    name: 'ver_vacantes',
    title: 'Ver vacantes',
    kind: 'read',
    description: 'Lista los puestos vacantes con su puesto, edificio y a quién reportarían.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    async run(args, ctx) {
      parseArgs(args, {});
      const d = await load(ctx.db);
      return out('Vacantes', capList(d.people.filter((p) => p.vacant).map((p) => card(d.tree, p))));
    },
  },
  {
    name: 'ver_alertas',
    title: 'Ver alertas',
    kind: 'read',
    description: 'Lista las alertas del organigrama (cuadrillas grandes, sin CPR, certificaciones vencidas o por vencer, OSHA faltante, avance bajo). No incluye badges.',
    inputSchema: {
      type: 'object',
      properties: { nivel: { type: 'string', enum: ['critica', 'aviso'], description: 'Opcional: solo críticas o solo avisos.' } },
      additionalProperties: false,
    },
    async run(args, ctx) {
      const a = parseArgs(args, { nivel: enumArg(['critica', 'aviso']) });
      const d = await load(ctx.db);
      let al = safeAlerts(d.tree, ctx.now);
      if (a.nivel) al = al.filter((x) => x.level === (a.nivel === 'critica' ? 'crit' : 'warn'));
      al.sort((x, y) => (x.level === y.level ? 0 : x.level === 'crit' ? -1 : 1));
      return out('Alertas', capList(al.map((x) => {
        const p = d.tree.byId.get(x.personId)!;
        return { persona: displayName(p), id: p.id, rol: ROLE_ES[p.role], nivel: x.level === 'crit' ? 'crítica' : 'aviso', detalle: alertText(x) };
      })));
    },
  },
];

// ─── Escritura en dos pasos ──────────────────────────────────────────────────

const CONFIRM_DESC =
  'Código de confirmación. NO lo inventes: llama primero SIN este campo para obtener la vista previa y el código; ' +
  'resume el cambio a Ricardo, espera su «sí» explícito y solo entonces repite la llamada con los mismos datos y este código.';

const WRITE_RULE =
  ' IMPORTANTE: es un cambio real. Primero llama sin «confirmacion» (no cambia nada, devuelve vista previa y código). ' +
  'Resume el cambio a Ricardo con sus palabras y pídele un «sí» explícito. Si no dice que sí, no la vuelvas a llamar.';

interface Plan {
  op: 'insert' | 'update';
  id: string | null;
  values: PersonValues;
  /** updated_at de las filas implicadas (si cambian, el código deja de valer). */
  versions: Record<string, string | null>;
  summary: string;
  notes?: string[];
}

async function twoStep(tool: string, args: Args, ctx: ToolCtx, plan: Plan, d: Data): Promise<ToolResult> {
  const bound = { op: plan.op, id: plan.id, values: plan.values, versions: plan.versions };
  const code = args.confirmacion as string | undefined;
  if (code === undefined) {
    return out('VISTA PREVIA — todavía NO se ha cambiado nada.', {
      cambio: plan.summary,
      ...(plan.notes?.length ? { ojo: plan.notes } : {}),
      siguiente_paso:
        `Muestra este resumen a Ricardo y pregúntale si lo confirma. Solo si responde que sí, vuelve a llamar a ${tool} ` +
        'con exactamente los mismos datos y el campo confirmacion. El código caduca en unos 10 minutos.',
      confirmacion: makeConfirmCode(ctx.confirmKey, ctx.caller.tokenId, tool, bound, ctx.now),
    });
  }
  if (!checkConfirmCode(ctx.confirmKey, ctx.caller.tokenId, tool, bound, code, ctx.now)) {
    return {
      isError: true,
      text: 'Confirmación no válida, caducada o de otros datos. No se cambió nada. Pide otra vista previa (sin «confirmacion») y vuelve a preguntar a Ricardo.',
    };
  }
  const id = plan.op === 'insert' ? randomUUID() : plan.id!;
  const res = await ctx.db.writePerson({
    op: plan.op,
    id,
    values: plan.values,
    expectedUpdatedAt: plan.op === 'update' ? plan.versions[id] ?? null : null,
    tokenId: ctx.caller.tokenId,
    tool,
  });
  if (!res.ok) {
    return {
      isError: true,
      text: res.reason === 'conflict'
        ? 'Alguien cambió estos datos mientras tanto. No se cambió nada. Pide otra vista previa.'
        : 'Esa persona ya no existe. No se cambió nada.',
    };
  }
  const after = recordToPerson(res.after);
  const people = [...d.people.filter((p) => p.id !== after.id), after];
  return out(`HECHO: ${plan.summary}`, detail(buildTree(people), after));
}

function requireSomeChange(values: PersonValues) {
  if (!Object.keys(values).length) throw new ToolError('No hay ningún cambio respecto a lo que ya está guardado.');
}

/** ¿Poner a `person` bajo `dest` crearía un ciclo? Sigue parent_id crudo (no el árbol saneado). */
function wouldCycle(d: Data, personId: string, destId: string): boolean {
  const seen = new Set<string>();
  let cur: string | null = destId;
  while (cur && !seen.has(cur)) {
    if (cur === personId) return true;
    seen.add(cur);
    cur = d.tree.byId.get(cur)?.parentId ?? null;
  }
  return descendants(d.tree, personId).some((x) => x.id === destId);
}

/** Valida jefe según las reglas de la app (PARENT_ROLE). null = Sin asignar. */
function checkBoss(d: Data, role: Role, bossId: string | null, selfId?: string): Person | null {
  if (bossId === null) {
    if (role === 'super') throw new ToolError('Un super debe reportar a la jefatura; no puede quedar «Sin asignar».');
    return null;
  }
  const boss = mustGet(d, bossId, 'persona (jefe)');
  const want = PARENT_ROLE[role];
  if (!want || boss.role !== want)
    throw new ToolError(`Un ${ROLE_ES[role]} debe reportar a un ${want ? ROLE_ES[want] : '—'}; ${displayName(boss)} es ${ROLE_ES[boss.role]}.`);
  if (selfId && (boss.id === selfId || wouldCycle(d, selfId, boss.id)))
    throw new ToolError('Ese cambio haría que alguien termine reportándose a sí mismo (ciclo). No se permite.');
  return boss;
}

const bossArg: Check = (v, key) => (v === 'sin_asignar' ? 'sin_asignar' : idArg(v, key));
const nameOf = (d: Data, id: string | null) => (id ? displayName(d.tree.byId.get(id)!) : 'Sin asignar');

const writeAnn = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };

const WRITE_TOOLS: ToolDef[] = [
  {
    name: 'anadir_persona',
    title: 'Añadir persona',
    kind: 'write',
    description:
      'Añade una persona (o un puesto vacante) al organigrama bajo un jefe. Reglas: super→jefatura, GF→super, foreman→GF, journeyman/aprendiz→foreman. ' +
      'Sin jefe («sin_asignar») queda en Sin asignar (no vale para supers). No guarda teléfonos ni certificaciones.' + WRITE_RULE,
    inputSchema: {
      type: 'object',
      properties: {
        nombre: { type: 'string', minLength: 1, maxLength: 80 },
        rol: { type: 'string', enum: ADDABLE_ROLES, description: 'super, gf, foreman, journeyman o apprentice (aprendiz).' },
        jefe_id: { type: 'string', maxLength: 64, description: 'Id del jefe directo, o «sin_asignar».' },
        edificio: { type: 'string', maxLength: 40, description: 'Opcional. Si se omite, toma el del jefe para journeyman/aprendiz.' },
        apodo: { type: 'string', maxLength: 40 },
        titulo: { type: 'string', maxLength: 80 },
        vacante: { type: 'boolean', description: 'true para crear un puesto vacante.' },
        confirmacion: { type: 'string', maxLength: 40, description: CONFIRM_DESC },
      },
      required: ['nombre', 'rol', 'jefe_id'],
      additionalProperties: false,
    },
    async run(args, ctx) {
      const a = parseArgs(
        args,
        { nombre: textArg(80), rol: enumArg(ADDABLE_ROLES), jefe_id: bossArg, edificio: textArg(40, { allowEmpty: true }), apodo: textArg(40, { allowEmpty: true }), titulo: textArg(80, { allowEmpty: true }), vacante: boolArg, confirmacion: codeArg },
        ['nombre', 'rol', 'jefe_id'],
      );
      const d = await load(ctx.db);
      const role = a.rol as Role;
      const bossId = a.jefe_id === 'sin_asignar' ? null : (a.jefe_id as string);
      const boss = checkBoss(d, role, bossId);
      const building = (a.edificio as string | undefined) ?? (boss && isCrew(role) ? boss.building : '');
      const values: PersonValues = {
        name: a.nombre as string,
        role,
        parent_id: bossId,
        building,
        ...(a.apodo ? { nickname: a.apodo as string } : {}),
        // title es NOT NULL en la base: siempre string ('' si no se dio). Nunca null.
        title: (a.titulo as string | undefined) ?? '',
        ...(a.vacante ? { vacant: true } : {}),
      };
      const dup = d.people.filter((p) => !p.vacant && norm(p.name) === norm(values.name!));
      return twoStep('anadir_persona', args, ctx, {
        op: 'insert',
        id: null,
        values,
        versions: bossId ? { [bossId]: d.versions.get(bossId) ?? null } : {},
        summary: `Añadir ${a.vacante ? 'un puesto VACANTE de' : `a «${values.name}» como`} ${ROLE_ES[role]} bajo ${nameOf(d, bossId)}${building ? `, edificio ${building}` : ''}.`,
        notes: dup.length ? [`Ya existe alguien con ese nombre: ${dup.slice(0, 3).map((p) => `${p.name} (${routeOf(d.tree, p) || 'Sin asignar'})`).join('; ')}.`] : [],
      }, d);
    },
  },
  {
    name: 'mover_persona',
    title: 'Mover persona',
    kind: 'write',
    description:
      'Cambia a quién reporta una persona (con todo lo que tenga debajo). Valida las reglas de puestos y que no se formen ciclos. ' +
      'La jefatura no se mueve; un super no puede ir a «sin_asignar». Journeyman/aprendiz toman el edificio del nuevo foreman.' + WRITE_RULE,
    inputSchema: {
      type: 'object',
      properties: {
        persona_id: { type: 'string', maxLength: 64 },
        nuevo_jefe_id: { type: 'string', maxLength: 64, description: 'Id del nuevo jefe, o «sin_asignar».' },
        confirmacion: { type: 'string', maxLength: 40, description: CONFIRM_DESC },
      },
      required: ['persona_id', 'nuevo_jefe_id'],
      additionalProperties: false,
    },
    async run(args, ctx) {
      const a = parseArgs(args, { persona_id: idArg, nuevo_jefe_id: bossArg, confirmacion: codeArg }, ['persona_id', 'nuevo_jefe_id']);
      const d = await load(ctx.db);
      const p = mustGet(d, a.persona_id as string);
      if (p.role === 'jefatura') throw new ToolError('La jefatura no se mueve.');
      const destId = a.nuevo_jefe_id === 'sin_asignar' ? null : (a.nuevo_jefe_id as string);
      const dest = checkBoss(d, p.role, destId, p.id);
      if ((destId ?? BENCH) === parentKey(d.tree.byId, p)) throw new ToolError(`${displayName(p)} ya reporta a ${nameOf(d, destId)}.`);
      const values: PersonValues = { parent_id: destId };
      if (dest && isCrew(p.role) && dest.building && dest.building !== p.building) values.building = dest.building;
      const n = headcount(d.tree, p.id);
      return twoStep('mover_persona', args, ctx, {
        op: 'update',
        id: p.id,
        values,
        versions: { [p.id]: d.versions.get(p.id) ?? null },
        summary: `Mover a ${displayName(p)} (${ROLE_ES[p.role]}) de ${bossOf(d.tree, p) ? displayName(bossOf(d.tree, p)!) : 'Sin asignar'} a ${nameOf(d, destId)}` +
          `${n ? `, con las ${n} personas que tiene debajo` : ''}${values.building ? `; su edificio pasa a ${values.building}` : ''}.`,
      }, d);
    },
  },
  {
    name: 'editar_persona',
    title: 'Editar datos de una persona',
    kind: 'write',
    description:
      'Edita datos NO sensibles: nombre, apodo, título, edificio y (solo foremen) circuitos asignados/terminados. ' +
      'No cambia teléfonos, certificaciones, puesto ni jefe (para eso usa mover_persona). Texto vacío en apodo/título los borra.' + WRITE_RULE,
    inputSchema: {
      type: 'object',
      properties: {
        persona_id: { type: 'string', maxLength: 64 },
        nombre: { type: 'string', minLength: 1, maxLength: 80 },
        apodo: { type: 'string', maxLength: 40 },
        titulo: { type: 'string', maxLength: 80 },
        edificio: { type: 'string', maxLength: 40 },
        circuitos_asignados: { type: 'integer', minimum: 0, maximum: 100000 },
        circuitos_terminados: { type: 'integer', minimum: 0, maximum: 100000 },
        confirmacion: { type: 'string', maxLength: 40, description: CONFIRM_DESC },
      },
      required: ['persona_id'],
      additionalProperties: false,
    },
    async run(args, ctx) {
      const a = parseArgs(
        args,
        { persona_id: idArg, nombre: textArg(80), apodo: textArg(40, { allowEmpty: true }), titulo: textArg(80, { allowEmpty: true }), edificio: textArg(40, { allowEmpty: true }), circuitos_asignados: intArg(0, 100000), circuitos_terminados: intArg(0, 100000), confirmacion: codeArg },
        ['persona_id'],
      );
      const d = await load(ctx.db);
      const p = mustGet(d, a.persona_id as string);
      const values: PersonValues = {};
      const changes: string[] = [];
      if (a.nombre !== undefined && a.nombre !== p.name) { values.name = a.nombre as string; changes.push(`nombre «${p.name}» → «${a.nombre}»`); }
      if (a.apodo !== undefined && (a.apodo || null) !== (p.nickname ?? null)) { values.nickname = (a.apodo as string) || null; changes.push(`apodo → ${a.apodo ? `«${a.apodo}»` : '(sin apodo)'}`); }
      if (a.titulo !== undefined && ((a.titulo as string) || '') !== (p.title ?? '')) { values.title = (a.titulo as string) || ''; changes.push(`título → ${a.titulo ? `«${a.titulo}»` : '(sin título)'}`); }
      if (a.edificio !== undefined && a.edificio !== p.building) { values.building = a.edificio as string; changes.push(`edificio ${p.building || '—'} → ${a.edificio || '—'}`); }
      if (a.circuitos_asignados !== undefined || a.circuitos_terminados !== undefined) {
        if (p.role !== 'foreman') throw new ToolError('Los circuitos solo se llevan en foremen.');
        const asg = (a.circuitos_asignados as number | undefined) ?? p.circuitsAssigned ?? 0;
        const done = (a.circuitos_terminados as number | undefined) ?? p.circuitsDone ?? 0;
        if (done > asg) throw new ToolError(`Los circuitos terminados (${done}) no pueden ser más que los asignados (${asg}).`);
        if (asg !== (p.circuitsAssigned ?? 0)) { values.circuits_assigned = asg; changes.push(`circuitos asignados → ${asg}`); }
        if (done !== (p.circuitsDone ?? 0)) { values.circuits_done = done; changes.push(`circuitos terminados → ${done}`); }
      }
      requireSomeChange(values);
      return twoStep('editar_persona', args, ctx, {
        op: 'update',
        id: p.id,
        values,
        versions: { [p.id]: d.versions.get(p.id) ?? null },
        summary: `Editar a ${displayName(p)} (${ROLE_ES[p.role]}): ${changes.join('; ')}.`,
      }, d);
    },
  },
  {
    name: 'marcar_vacante',
    title: 'Marcar puesto como vacante (retirar persona)',
    kind: 'write',
    description:
      'Retira a una persona dejando su puesto como VACANTE: quien le reportaba sigue en su sitio. Es la forma de «sacar» a alguien; ' +
      'no se borra nada (el borrado definitivo solo se hace desde la app).' + WRITE_RULE,
    inputSchema: {
      type: 'object',
      properties: {
        persona_id: { type: 'string', maxLength: 64 },
        confirmacion: { type: 'string', maxLength: 40, description: CONFIRM_DESC },
      },
      required: ['persona_id'],
      additionalProperties: false,
    },
    async run(args, ctx) {
      const a = parseArgs(args, { persona_id: idArg, confirmacion: codeArg }, ['persona_id']);
      const d = await load(ctx.db);
      const p = mustGet(d, a.persona_id as string);
      if (p.role === 'jefatura') throw new ToolError('La jefatura no se puede marcar como vacante.');
      if (p.vacant) throw new ToolError('Ese puesto ya está vacante.');
      const n = kidsOf(d.tree, p.id).filter((k) => !k.vacant).length;
      return twoStep('marcar_vacante', args, ctx, {
        op: 'update',
        id: p.id,
        values: { vacant: true },
        versions: { [p.id]: d.versions.get(p.id) ?? null },
        summary: `Retirar a ${p.name} (${ROLE_ES[p.role]}${bossOf(d.tree, p) ? `, bajo ${displayName(bossOf(d.tree, p)!)}` : ''}) y dejar su puesto como VACANTE` +
          `${n ? `; las ${n} personas que le reportan se quedan donde están` : ''}.`,
      }, d);
    },
  },
  {
    name: 'ocupar_vacante',
    title: 'Ocupar un puesto vacante',
    kind: 'write',
    description: 'Pone a una persona en un puesto que estaba vacante (mismo puesto y mismo jefe).' + WRITE_RULE,
    inputSchema: {
      type: 'object',
      properties: {
        persona_id: { type: 'string', maxLength: 64, description: 'Id del puesto vacante (de ver_vacantes).' },
        nombre: { type: 'string', minLength: 1, maxLength: 80 },
        apodo: { type: 'string', maxLength: 40 },
        confirmacion: { type: 'string', maxLength: 40, description: CONFIRM_DESC },
      },
      required: ['persona_id', 'nombre'],
      additionalProperties: false,
    },
    async run(args, ctx) {
      const a = parseArgs(args, { persona_id: idArg, nombre: textArg(80), apodo: textArg(40, { allowEmpty: true }), confirmacion: codeArg }, ['persona_id', 'nombre']);
      const d = await load(ctx.db);
      const p = mustGet(d, a.persona_id as string);
      if (!p.vacant) throw new ToolError('Ese puesto no está vacante.');
      const values: PersonValues = { vacant: false, name: a.nombre as string, nickname: (a.apodo as string | undefined) || null };
      return twoStep('ocupar_vacante', args, ctx, {
        op: 'update',
        id: p.id,
        values,
        versions: { [p.id]: d.versions.get(p.id) ?? null },
        summary: `Poner a «${values.name}» en el puesto vacante de ${ROLE_ES[p.role]} bajo ${bossOf(d.tree, p) ? displayName(bossOf(d.tree, p)!) : 'Sin asignar'}.`,
      }, d);
    },
  },
];

for (const t of READ_TOOLS) t.annotations = readOnly;
for (const t of WRITE_TOOLS) t.annotations = writeAnn;

export const ALL_TOOLS: ToolDef[] = [...READ_TOOLS, ...WRITE_TOOLS];

/** Lista visible para este usuario (los de solo lectura no ven herramientas de escritura). */
export function listTools(caller: Caller) {
  return ALL_TOOLS.filter((t) => (t.kind === 'read' ? caller.canRead : caller.canWrite)).map((t) => ({
    name: t.name,
    title: t.title,
    description: t.description,
    inputSchema: t.inputSchema,
    annotations: t.annotations,
  }));
}

export async function callTool(name: string, args: Args, ctx: ToolCtx): Promise<ToolResult> {
  const tool = ALL_TOOLS.find((t) => t.name === name);
  if (!tool) return { isError: true, text: 'Herramienta desconocida.' };
  // Denegación por defecto: cada herramienta exige su permiso, esté o no en la lista mostrada.
  const allowed = tool.kind === 'read' ? ctx.caller.canRead : ctx.caller.canWrite;
  if (!allowed) return { isError: true, text: 'Permiso denegado.' };
  try {
    const r = await tool.run(args, ctx);
    return r.text.length > MAX_TEXT ? { ...r, text: r.text.slice(0, MAX_TEXT) + '\n…(recortado)' } : r;
  } catch (e) {
    if (e instanceof ToolError) return { isError: true, text: e.message };
    throw e;
  }
}
