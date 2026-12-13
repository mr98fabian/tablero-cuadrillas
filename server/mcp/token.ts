/**
 * Tokens personales MCP. Formato: `cos_mcp_` + 256 bits aleatorios en base64url (43 caracteres).
 * En la base de datos SOLO se guarda el hash SHA-256 (hex). El token en claro se muestra una vez
 * al crearlo (scripts/mcp-token.mjs) y nunca se registra, se devuelve ni se acepta por query string.
 */
import { createHash, randomBytes } from 'node:crypto';

export const TOKEN_PREFIX = 'cos_mcp_';
export const TOKEN_RE = /^cos_mcp_[A-Za-z0-9_-]{43}$/;

export function generateToken(): string {
  return TOKEN_PREFIX + randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export const looksLikeToken = (s: string) => TOKEN_RE.test(s);

/** Extrae el token SOLO de `Authorization: Bearer <token>`. Cualquier otra forma → null. */
export function bearerFrom(header: string | string[] | undefined): string | null {
  if (typeof header !== 'string') return null;
  const m = /^Bearer ([^\s]+)$/i.exec(header.trim());
  if (!m) return null;
  return looksLikeToken(m[1]!) ? m[1]! : null;
}
