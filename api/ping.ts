/**
 * Keep-alive endpoint: hace una consulta ligera a Supabase
 * para evitar que el proyecto se pause por inactividad (plan gratis).
 * Se invoca diariamente via cron de Vercel.
 */
import type { VercelRequest, VercelResponse } from '@vercel/node';

export default async function handler(_req: VercelRequest, res: VercelResponse) {
  const url = process.env.VITE_SUPABASE_URL;
  const key = process.env.VITE_SUPABASE_ANON_KEY;

  if (!url || !key) {
    return res.status(200).json({ ok: false, reason: 'missing env vars' });
  }

  try {
    const r = await fetch(`${url}/rest/v1/data_version?select=version&id=eq.1`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
    });
    const data = (await r.json()) as Array<{ version?: number }> | null;
    return res.status(200).json({ ok: true, version: data?.[0]?.version ?? null });
  } catch (err) {
    return res.status(200).json({ ok: false, error: String(err) });
  }
}
