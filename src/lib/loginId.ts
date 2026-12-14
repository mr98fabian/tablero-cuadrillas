/**
 * Login por «usuario o correo» sin backend nuevo ni tabla pública de mapeo.
 *
 * - Con «@» → es un correo y se usa tal cual (solo trim). El owner entra igual que antes.
 * - Sin «@» → es un nombre de usuario: trim + minúsculas, formato estricto y mapeo
 *   determinístico a un correo interno NO entregable bajo un subdominio nuestro
 *   (sin MX). Ese correo solo existe en Supabase Auth: lo crea el admin en el dashboard.
 *
 * Nunca se consulta si el usuario existe (sin enumeración) y el correo interno no se
 * muestra en la UI ni en errores.
 */

/** Subdominio controlado y sin correo. ÚNICA fuente de verdad del dominio interno. */
export const USERNAME_EMAIL_DOMAIN = 'usuarios.ricardocuadrilla.com';

/**
 * Usuario: 3–32 caracteres ASCII en minúscula. Empieza con letra o número; puede llevar
 * «.», «_» o «-» como separadores, pero nunca al final ni dos seguidos
 * (así el correo interno siempre es válido para Supabase).
 */
export const USERNAME_RE = /^[a-z0-9](?:[a-z0-9]|[._-](?=[a-z0-9])){2,31}$/;

/** Correo: forma básica (una sola «@», sin espacios, con dominio con punto). */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type LoginId =
  | { ok: true; kind: 'email' | 'username'; email: string }
  | { ok: false };

/** Normaliza un nombre de usuario (trim + minúsculas). No valida. */
export const normalizeUsername = (raw: string) => raw.trim().toLowerCase();

/** Correo interno de un usuario ya normalizado y válido. */
export const usernameToEmail = (username: string) => `${username}@${USERNAME_EMAIL_DOMAIN}`;

/** Convierte lo escrito en «Usuario o correo» en el correo que recibe Supabase Auth. */
export function resolveLoginId(raw: string): LoginId {
  const v = raw.trim();
  if (v.includes('@')) return EMAIL_RE.test(v) ? { ok: true, kind: 'email', email: v } : { ok: false };
  const u = normalizeUsername(v);
  return USERNAME_RE.test(u) ? { ok: true, kind: 'username', email: usernameToEmail(u) } : { ok: false };
}
