/**
 * Errores de guardado legibles. PostgREST devuelve `error` como objeto plano
 * ({ code, message, details, hint }) — NO es `instanceof Error` — y antes se mostraba
 * «error desconocido». Aquí se normaliza cualquier forma a código + mensaje útil,
 * sin filtrar datos personales (los `details` de Postgres tipo «Failing row contains (...)»
 * incluyen la fila completa, con teléfono: nunca se muestran ni se loguean).
 */

export interface SaveErrorInfo {
  code: string | null;
  message: string;
  details: string | null;
  hint: string | null;
}

/** Error propio del cliente (sin red) con código estable. */
export class SyncError extends Error {
  code: string;
  details: string | null;
  hint: string | null;
  constructor(code: string, message: string, extra: { details?: string; hint?: string } = {}) {
    super(message);
    this.name = 'SyncError';
    this.code = code;
    this.details = extra.details ?? null;
    this.hint = extra.hint ?? null;
  }
}

/** El guardado borraría en masa: la UI debe pedir confirmación explícita con el número exacto. */
export class MassDeleteError extends SyncError {
  count: number;
  total: number;
  constructor(count: number, total: number) {
    super('BORRADO_MASIVO', `El guardado borraría ${count} de ${total} personas.`);
    this.name = 'MassDeleteError';
    this.count = count;
    this.total = total;
  }
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** Quita contenido de filas (datos personales) y recorta. */
function safeDetail(v: string | null): string | null {
  if (!v) return null;
  if (/failing row contains|key \(.*\)=\(/i.test(v)) return null;
  return v.length > 200 ? v.slice(0, 200) + '…' : v;
}

export function toSaveErrorInfo(err: unknown): SaveErrorInfo {
  if (err && typeof err === 'object') {
    const o = err as Record<string, unknown>;
    const code = str(o.code);
    const message = str(o.message) ?? (err instanceof Error ? str(err.message) : null) ?? (code ? `código ${code}` : 'sin mensaje del servidor');
    return { code, message, details: safeDetail(str(o.details)), hint: safeDetail(str(o.hint)) };
  }
  if (typeof err === 'string' && err.trim()) return { code: null, message: err.trim(), details: null, hint: null };
  return { code: null, message: 'sin mensaje del servidor', details: null, hint: null };
}

const FRIENDLY: Record<string, string> = {
  '23502': 'falta un dato obligatorio',
  '23503': 'un jefe no existe en el servidor',
  '23505': 'id repetido',
  '22023': 'datos inválidos',
  '42501': 'sin permiso para guardar (solo el admin activo edita)',
  '40001': 'otro cambio llegó antes; se recargó el tablero, repite tu cambio',
  PGRST202: 'el servidor no tiene la función de guardado (falta aplicar supabase/schema.sql)',
  NO_HIDRATADO: 'el tablero no terminó de cargar desde el servidor; recarga antes de editar',
  SIN_CONEXION: 'sin conexión',
  BORRADO_MASIVO: 'borrado masivo bloqueado',
};

/** Texto para el toast: «No se pudo guardar (código X): explicación — mensaje. detalle». */
export function formatSaveError(err: unknown): string {
  const i = toSaveErrorInfo(err);
  const friendly = i.code ? FRIENDLY[i.code] : undefined;
  const head = `No se pudo guardar${i.code ? ` (código ${i.code})` : ''}`;
  const body = friendly && friendly !== i.message ? `${friendly} — ${i.message}` : i.message;
  const tail = [i.details, i.hint].filter(Boolean).join(' ');
  return `${head}: ${body}${tail ? `. ${tail}` : ''}`;
}

/**
 * ¿El error es de RED (no hubo respuesta del servidor)? Solo eso es «Sin conexión».
 * Si el servidor respondió con un código (PostgREST PGRST*, Postgres 42501, P0001…) NO es falta
 * de conexión: es un error real que se muestra con su código. Antes todo se trataba como offline
 * y el admin veía «Sin conexión — datos de las --:--» con 0 personas aunque la red funcionara.
 */
export function isNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  if (err instanceof SyncError) return false;
  if (err instanceof TypeError) return true; // fetch() rechazado: sin red / CORS / DNS
  const o = err && typeof err === 'object' ? (err as Record<string, unknown>) : null;
  if (o && str(o.code)) return false;
  const msg = (o ? str(o.message) : typeof err === 'string' ? err : null) ?? '';
  return /failed to fetch|networkerror|network request failed|load failed|fetch failed|err_network|err_internet|timed? ?out|aborted/i.test(msg);
}

const LOAD_FRIENDLY: Record<string, string> = {
  PGRST202: 'el servidor no expone get_people_admin (aplicar supabase/schema.sql y recargar el esquema de la API)',
  PGRST203: 'get_people_admin está duplicada en el servidor (sobrecarga ambigua)',
  PGRST301: 'la sesión expiró o no es válida; vuelve a entrar',
  PGRST303: 'la sesión expiró; vuelve a entrar',
  '42501': 'sin acceso: la sesión no tiene un rol admin/owner activo en el servidor',
  '42883': 'falta una función en el servidor (aplicar supabase/schema.sql)',
  SIN_VERSION: 'no se pudo leer data_version (¿perfil inactivo?)',
  VERSION_INESTABLE: 'el tablero cambiaba mientras se leía; reintenta',
  RESPUESTA_INVALIDA: 'respuesta inesperada del servidor',
};

/** Texto del banner de error de CARGA: «No se pudo cargar del servidor (código X): explicación — mensaje». */
export function formatLoadError(err: unknown): string {
  const i = toSaveErrorInfo(err);
  const friendly = i.code ? LOAD_FRIENDLY[i.code] : undefined;
  const head = `No se pudo cargar del servidor${i.code ? ` (código ${i.code})` : ''}`;
  const body = friendly && friendly !== i.message ? `${friendly} — ${i.message}` : i.message;
  const tail = [i.details, i.hint].filter(Boolean).join(' ');
  return `${head}: ${body}${tail ? `. ${tail}` : ''}`;
}

/** Log estructurado (sin filas ni secretos). */
export function logSaveError(where: string, err: unknown): void {
  console.error(`[cuadrilla:${where}]`, toSaveErrorInfo(err));
}
