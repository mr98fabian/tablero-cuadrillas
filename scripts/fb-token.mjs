#!/usr/bin/env node
/**
 * Genera el link secreto de la Bitácora (/f/<TOKEN>) y los valores de las variables de Vercel.
 * El TOKEN se imprime UNA vez en esta terminal y no se guarda en ningún archivo. En Vercel solo va su SHA-256.
 *
 *   node scripts/fb-token.mjs            → token nuevo + FB_TOKEN_SHA256 + FB_COOKIE_SECRET sugerido
 *   node scripts/fb-token.mjs --hash     → pide un token por stdin y solo imprime su SHA-256
 */
import { createHash, randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline';

const sha = (t) => createHash('sha256').update(t, 'utf8').digest('hex');

if (process.argv.includes('--hash')) {
  const rl = createInterface({ input: process.stdin });
  rl.once('line', (t) => { console.log(sha(t.trim())); rl.close(); });
} else {
  const token = randomBytes(32).toString('base64url'); // 43 caracteres, 256 bits
  console.log('\nLINK (cópialo a un lugar seguro; NO lo pegues en git, PR, chats ni reportes):');
  console.log(`  https://ricardocuadrilla.com/f/${token}\n`);
  console.log('Variables de entorno en Vercel (Production y Preview; NUNCA con prefijo VITE_):');
  console.log(`  FB_TOKEN_SHA256    = ${sha(token)}`);
  console.log(`  FB_COOKIE_SECRET   = ${randomBytes(32).toString('base64url')}   (solo la primera vez; no hace falta cambiarlo al rotar)`);
  console.log('  FB_SESSION_VERSION = 1   (al ROTAR: súbelo en 1)\n');
  console.log('Después: Redeploy. Las variables NO aplican a despliegues anteriores.\n');
}
