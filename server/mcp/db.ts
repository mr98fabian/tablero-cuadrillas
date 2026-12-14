/**
 * Puerto de datos del MCP. El handler solo conoce esta interfaz (inyectable en tests).
 * NO hay métodos para crear tokens, cuentas, perfiles ni roles: un token no puede crear nada de eso.
 *
 * La implementación real habla con PostgREST usando la clave de servidor (service role), que
 * salta RLS: por eso aquí se seleccionan columnas EXPLÍCITAS (nunca `phone`, nunca `*`) y las
 * escrituras pasan por la RPC `mcp_write_person`, que vuelve a imponer las reglas en SQL.
 */

export type Scope = 'read' | 'write';

export interface TokenRecord {
  tokenId: string;
  userId: string;
  scopes: string[];
  expiresAt: string | null;
  revokedAt: string | null;
  /** Rol del perfil dueño del token (owner/admin/viewer) o null si no hay perfil. */
  rol: string | null;
  activo: boolean;
}

/** Fila de people tal como la usa el MCP. Puede traer campos de más (p. ej. phone en una DB falsa): se ignoran. */
export interface PersonRecord {
  id: string;
  name: string;
  nickname: string | null;
  role: string;
  title: string | null;
  parent_id: string | null;
  building: string | null;
  certs: unknown;
  circuits_assigned: number | null;
  circuits_done: number | null;
  vacant: boolean | null;
  updated_at: string | null;
}

/** Solo campos no sensibles. phone y certs no existen aquí a propósito. */
export interface PersonValues {
  name?: string;
  nickname?: string | null;
  role?: string;
  title?: string | null;
  parent_id?: string | null;
  building?: string;
  circuits_assigned?: number | null;
  circuits_done?: number | null;
  vacant?: boolean;
}

export const WRITABLE_FIELDS = [
  'name', 'nickname', 'role', 'title', 'parent_id', 'building', 'circuits_assigned', 'circuits_done', 'vacant',
] as const;

export interface WriteRequest {
  op: 'insert' | 'update';
  id: string;
  values: PersonValues;
  /** Para update: updated_at leído antes (bloqueo optimista). */
  expectedUpdatedAt: string | null;
  tokenId: string;
  tool: string;
}

export type WriteResult = { ok: true; after: PersonRecord } | { ok: false; reason: 'not_found' | 'conflict' };

export interface McpDb {
  authenticate(tokenHash: string): Promise<TokenRecord | null>;
  /** true = permitido; false = se pasó del límite en la ventana actual. */
  rateHit(tokenId: string, windowSeconds: number, limit: number): Promise<boolean>;
  listPeople(): Promise<PersonRecord[]>;
  writePerson(req: WriteRequest): Promise<WriteResult>;
}

/** Columnas que el MCP lee. Sin phone. */
export const PEOPLE_COLUMNS =
  'id,name,nickname,role,title,parent_id,building,certs,circuits_assigned,circuits_done,vacant,updated_at';

const PAGE = 1000;
const MAX_ROWS = 10_000;

export class DbError extends Error {
  constructor() {
    super('db');
    this.name = 'DbError';
  }
}

export function createSupabaseDb(url: string, serviceKey: string, fetchImpl: typeof fetch = fetch): McpDb {
  const base = url.replace(/\/+$/, '') + '/rest/v1';
  const headers = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };

  async function call(path: string, init: RequestInit = {}): Promise<unknown> {
    let r: Response;
    try {
      r = await fetchImpl(base + path, { ...init, headers: { ...headers, ...(init.headers ?? {}) } });
    } catch {
      throw new DbError();
    }
    // Nunca propagar el cuerpo del error (puede traer detalles internos).
    if (!r.ok) throw new DbError();
    const text = await r.text();
    return text ? JSON.parse(text) : null;
  }

  const rpc = (fn: string, args: Record<string, unknown>) =>
    call(`/rpc/${fn}`, { method: 'POST', body: JSON.stringify(args) });

  return {
    async authenticate(tokenHash) {
      const rows = (await rpc('mcp_authenticate', { p_token_hash: tokenHash })) as Array<Record<string, unknown>> | null;
      const r = rows?.[0];
      if (!r) return null;
      return {
        tokenId: String(r.token_id),
        userId: String(r.user_id),
        scopes: Array.isArray(r.scopes) ? r.scopes.map(String) : [],
        expiresAt: (r.expires_at as string | null) ?? null,
        revokedAt: (r.revoked_at as string | null) ?? null,
        rol: (r.rol as string | null) ?? null,
        activo: r.activo === true,
      };
    },

    async rateHit(tokenId, windowSeconds, limit) {
      const ok = await rpc('mcp_rate_hit', { p_token_id: tokenId, p_window_seconds: windowSeconds, p_limit: limit });
      return ok === true;
    },

    async listPeople() {
      const out: PersonRecord[] = [];
      for (let offset = 0; offset < MAX_ROWS; offset += PAGE) {
        const page = (await call(
          `/people?select=${PEOPLE_COLUMNS}&order=id.asc&limit=${PAGE}&offset=${offset}`,
        )) as PersonRecord[] | null;
        if (!page?.length) break;
        out.push(...page);
        if (page.length < PAGE) break;
      }
      return out;
    },

    async writePerson(req) {
      const res = (await rpc('mcp_write_person', {
        p_op: req.op,
        p_id: req.id,
        p_values: req.values,
        p_expected_updated_at: req.expectedUpdatedAt,
        p_token_id: req.tokenId,
        p_tool: req.tool,
      })) as { ok?: boolean; reason?: string; after?: PersonRecord } | null;
      if (res?.ok === true && res.after) return { ok: true, after: res.after };
      if (res?.reason === 'not_found' || res?.reason === 'conflict') return { ok: false, reason: res.reason };
      throw new DbError();
    },
  };
}
