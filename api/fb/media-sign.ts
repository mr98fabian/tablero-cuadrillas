/** /api/fb/media-sign — Bitácora del Foreman. Exige la cookie firmada de /f/. Lógica en server/fb/api.ts. */
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { handleMediaSign } from '../../server/fb/api.js';
import { runFbApi } from '../../server/fb/vercel.js';

export default function handler(req: VercelRequest, res: VercelResponse) {
  return runFbApi(req, res, handleMediaSign);
}
