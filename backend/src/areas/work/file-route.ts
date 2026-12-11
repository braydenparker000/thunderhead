// PUT /v1/work/orders/:id/files/:file (API.md §11.19, MUSE-PROTOCOL.md §3a): Muse uploads a picture,
// PDF, CSV or text for an order it holds, as raw bytes (≤ 25 MiB, `TH-File-Name`, `TH-Sha256`), kept
// as a chat file is (areas/files): Core checks the order and the file first, then the bytes go into
// the private bucket, then the row and the order's list (files.ts), so a row never names missing
// bytes. If that last step fails, the bytes this request put are taken out again (never bytes that
// were there before, nor any a row names by then), so a refused upload leaves nothing behind. The
// same id with the same bytes again answers 200 with the file. Nothing here logs a name, a type or a
// byte.
import type { Context } from 'hono';
import type { FileResponse } from '../../../../shared/contract/files.ts';
import { FILE_LIMITS } from '../../../../shared/contract/files.ts';
import type { AppEnv } from '../../http/auth';
import { idParam } from '../../http/caller';
import { ApiError } from '../../http/errors';
import { value } from '../../lib/result';
import { coreObject } from '../../objects/core';
import { fresh } from '../../objects/rpc';
import { fileKey, mediaType, safeName } from '../files/wire';
import { putNew, sha256 } from '../import/vault';

const SHA = /^[0-9a-f]{64}$/;
const bad = (path: string, issue: string) => new ApiError('validation', [{ path, issue }]);

export async function museFile(c: Context<AppEnv>) {
  const orderId = idParam(c, 'id');
  const id = idParam(c, 'file');
  const vault = (c.env as { VAULT?: R2Bucket }).VAULT;
  if (!vault) throw new ApiError('not_configured');
  const name = safeName(c.req.header('TH-File-Name'));
  const type = mediaType(c.req.header('Content-Type'));
  if (c.req.header('TH-Seconds') !== undefined) throw bad('TH-Seconds', 'only on a voice memo, never from Muse');
  const sha = (c.req.header('TH-Sha256') ?? '').trim().toLowerCase();
  if (!SHA.test(sha)) throw bad('TH-Sha256', 'hex SHA-256 of the body');
  const core = coreObject(c.env);
  // The order and the file before any byte is read or stored: a refusal stores nothing.
  const had = value(await fresh(core.workFileCheck(orderId, id, sha, type)));
  if (had) return c.json(had satisfies FileResponse, 200);
  const bytes = await c.req.arrayBuffer();
  if (bytes.byteLength > FILE_LIMITS.bytes) throw new ApiError('too_large');
  if (bytes.byteLength === 0) throw bad('body', 'the file is empty');
  if ((await sha256(bytes)) !== sha) throw bad('TH-Sha256', 'does not match the body');
  const key = fileKey(id, type);
  let stored: 'new' | 'had' | 'conflict';
  try {
    stored = await putNew(vault, key, bytes, sha, type);
  } catch {
    throw new ApiError('upstream');
  }
  if (stored === 'conflict') throw new ApiError('conflict');
  const f = { id, key, name, type, bytes: bytes.byteLength, sha256: sha, seconds: null, text: null };
  try {
    const out = value(await fresh(core.workFile(orderId, f)));
    return c.json(out.file satisfies FileResponse, out.created ? 201 : 200);
  } catch (e) {
    if (stored === 'new') await dropOrphan(vault, key, () => fresh(core.workFileKnown(id)));
    throw e;
  }
}

/** Takes out bytes this request put when their row was not made: only once Core says no row names
 * the id (a racing upload of the same bytes may have made it), and never when that can't be asked. */
async function dropOrphan(vault: R2Bucket, key: string, known: () => Promise<boolean>): Promise<void> {
  try {
    if (await known()) return;
    await vault.delete(key);
  } catch {
    // Left in the bucket: an object no row names is never served (downloads go by the row).
  }
}
