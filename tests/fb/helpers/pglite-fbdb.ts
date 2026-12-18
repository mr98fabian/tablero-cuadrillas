/**
 * FbDb sobre PGlite (Postgres real en proceso) con supabase/foreman.sql aplicado.
 * Lo usan los tests y el servidor local de pruebas (scripts/fb-local-server.ts).
 * Storage se emula: las «URLs firmadas» apuntan a `uploadBase` y `putObject` escribe en storage.objects
 * (así fb_sync_batch comprueba la existencia del binario con la misma SQL que en Supabase).
 */
import type { PGlite } from '@electric-sql/pglite';
import { randomBytes } from 'node:crypto';
import { DbError, type FbDb, type PullPage } from '../../../server/fb/db';

export interface PgliteFbDb extends FbDb {
  pg: PGlite;
  putObject(path: string, bytes: Uint8Array, mime: string): Promise<'ok' | 'exists'>;
  readObject(path: string): Uint8Array | null;
  tokenFor(path: string): string | undefined;
}

export function createPgliteFbDb(pg: PGlite, uploadBase = 'memory://storage'): PgliteFbDb {
  const blobs = new Map<string, Uint8Array>();
  const tokens = new Map<string, string>();
  const wrap = async <T>(f: () => Promise<T>): Promise<T> => {
    try {
      return await f();
    } catch (e) {
      const code = (e as { code?: string }).code ?? null;
      throw new DbError((e as Error).message, code, 400);
    }
  };
  return {
    pg,
    async syncBatch(payload) {
      return wrap(async () => (await pg.query<{ r: Awaited<ReturnType<FbDb['syncBatch']>> }>('select fb_sync_batch($1::jsonb) as r', [JSON.stringify(payload)])).rows[0]!.r);
    },
    async pull(since, limit) {
      return wrap(async () => (await pg.query<{ r: PullPage }>('select fb_pull($1, $2) as r', [since, limit])).rows[0]!.r);
    },
    async objectSize(path) {
      const r = await pg.query<{ s: string | null }>('select fb_media_object_size($1) as s', [path]);
      const s = r.rows[0]?.s;
      return s === null || s === undefined ? null : Number(s);
    },
    async signUpload(path) {
      const t = randomBytes(12).toString('hex');
      tokens.set(path, t);
      return `${uploadBase}/upload/sign/fb-media/${path}?token=${t}`;
    },
    async signDownload(path) {
      return blobs.has(path) ? `${uploadBase}/object/fb-media/${path}?token=${randomBytes(6).toString('hex')}` : null;
    },
    async mediaPathById(id) {
      const r = await pg.query<{ storage_path: string }>('select storage_path from fb_media where id = $1', [id]);
      return r.rows[0]?.storage_path ?? null;
    },
    async gateBlocked(key, w, limit) {
      return (await pg.query<{ b: boolean }>('select fb_gate_blocked($1, $2, $3) as b', [key, w, limit])).rows[0]!.b;
    },
    async gateFail(key, w) {
      await pg.query('select fb_gate_fail($1, $2)', [key, w]);
    },
    async putObject(path, bytes, mime) {
      // Como Storage sin upsert: si ya existe → «The resource already exists» (409).
      const ins = await pg.query(
        `insert into storage.objects (bucket_id, name, metadata) values ('fb-media', $1, jsonb_build_object('size', $2::bigint, 'mimetype', $3::text))
         on conflict (bucket_id, name) do nothing returning id`, [path, bytes.byteLength, mime]);
      if (ins.rows.length === 0) return 'exists';
      blobs.set(path, bytes);
      return 'ok';
    },
    readObject(path) {
      return blobs.get(path) ?? null;
    },
    tokenFor(path) {
      return tokens.get(path);
    },
  };
}
