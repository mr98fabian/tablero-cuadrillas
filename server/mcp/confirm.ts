/**
 * Confirmación en dos pasos para escrituras (sin estado en servidor).
 *
 * Paso 1: la herramienta se llama SIN `confirmacion` → no escribe; devuelve una vista previa y un
 * código. Paso 2: tras el «sí» de Ricardo, se llama otra vez con los MISMOS datos y ese código.
 *
 * El código es un HMAC de: herramienta + plan normalizado + versión (updated_at) de las filas
 * implicadas + id del token + ventana de 10 min. Cambiar cualquier dato, usar otro token, que
 * alguien edite la fila mientras tanto o dejar pasar ~10-20 min lo invalida.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export const CONFIRM_WINDOW_MS = 10 * 60 * 1000;
const CODE_RE = /^ok-[0-9a-f]{16}$/;

/** Deriva la clave de confirmación de un secreto de servidor (no se guarda en ningún lado). */
export function deriveConfirmKey(serverSecret: string): Buffer {
  return createHmac('sha256', serverSecret).update('cuadrilla-mcp-confirm-v1').digest();
}

/** JSON estable (claves ordenadas) para que el mismo plan dé el mismo código. */
export function stable(v: unknown): string {
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
  if (v && typeof v === 'object') {
    return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + stable((v as Record<string, unknown>)[k])).join(',') + '}';
  }
  return JSON.stringify(v ?? null);
}

function codeFor(key: Buffer, tokenId: string, tool: string, plan: unknown, window: number): string {
  const mac = createHmac('sha256', key).update(`${window}|${tokenId}|${tool}|${stable(plan)}`).digest('hex');
  return 'ok-' + mac.slice(0, 16);
}

export function makeConfirmCode(key: Buffer, tokenId: string, tool: string, plan: unknown, now: number): string {
  return codeFor(key, tokenId, tool, plan, Math.floor(now / CONFIRM_WINDOW_MS));
}

export function checkConfirmCode(key: Buffer, tokenId: string, tool: string, plan: unknown, code: string, now: number): boolean {
  if (!CODE_RE.test(code)) return false;
  const w = Math.floor(now / CONFIRM_WINDOW_MS);
  for (const win of [w, w - 1]) {
    const expected = Buffer.from(codeFor(key, tokenId, tool, plan, win));
    const got = Buffer.from(code);
    if (expected.length === got.length && timingSafeEqual(expected, got)) return true;
  }
  return false;
}
