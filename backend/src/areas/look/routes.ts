// /v1/look/chapel (API.md §11.31): the look Evening Chapel's pre-rendered room, its stills, light maps
// and moves, and its clock's hands and moons (frontend/chapel/), about 69 MB a release, kept in the
// private bucket under chapel/<release>/ and read by the owner's phone only, which keeps them
// (frontend/chapel/assets.js). Read-only: a release is put in the bucket from outside the Worker and never
// changed in place (a fix is a new release). Only a release's own shapes are served, scene.json and
// live.json at its top and room/, still/, video/ and sprites/ files of known kinds; any other name is not
// found. A release's list names those files with their sizes and the bucket's etags, so a phone moving to a
// newer release keeps the files it did not change instead of fetching them again.
import { type Context, Hono } from 'hono';
import type { ChapelFile, ChapelReleaseResponse } from '../../../../shared/contract/api';
import { type AppEnv, guard } from '../../http/auth';
import { ApiError } from '../../http/errors';
import { serveFile } from '../library/file';

const RELEASE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const TOP = new Set(['scene.json', 'live.json']);
const DIRS = new Set(['room', 'still', 'video', 'sprites']);
const FILE = /^[A-Za-z0-9_-]{1,40}\.(jpg|png|webp|bin|mp4)$/;
const TYPES: Record<string, string> = {
  json: 'application/json',
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  bin: 'application/octet-stream',
  mp4: 'video/mp4',
};

/** A release's file in the bucket, with its type; null for any name a release does not hold. */
export function chapelFile(release: string, dir: string | null, file: string): { key: string; type: string } | null {
  if (!RELEASE.test(release)) return null;
  if (dir === null ? !TOP.has(file) : !DIRS.has(dir) || !FILE.test(file)) return null;
  const type = TYPES[file.slice(file.lastIndexOf('.') + 1)];
  return type ? { key: `chapel/${release}/${dir === null ? '' : `${dir}/`}${file}`, type } : null;
}

const serve = (c: Context<AppEnv>, dir: string | null) => {
  const f = chapelFile(c.req.param('release') ?? '', dir, c.req.param('file') ?? '');
  if (!f) throw new ApiError('not_found');
  return serveFile(c, f.key, f.type);
};

/** What a release holds: each of its own files (the names the routes below serve; anything else the bucket keeps
 * under it is left out) with its size and the bucket's etag, from the bucket's list of the release. Not found for
 * a release named otherwise or one the bucket holds none of. */
const listing = async (c: Context<AppEnv>) => {
  const release = c.req.param('release') ?? '';
  if (!RELEASE.test(release)) throw new ApiError('not_found');
  const prefix = `chapel/${release}/`; // with its slash: r1 is not r10
  const files: ChapelFile[] = [];
  let cursor: string | undefined;
  do {
    const page = await c.env.VAULT.list({ prefix, cursor });
    for (const o of page.objects) {
      const path = o.key.slice(prefix.length);
      const [a, b, more] = path.split('/');
      const own = more === undefined && (b === undefined ? chapelFile(release, null, a) : chapelFile(release, a, b));
      if (own) files.push({ path, size: o.size, etag: o.etag });
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  if (!files.length) throw new ApiError('not_found');
  const body: ChapelReleaseResponse = { release, files };
  return c.json(body);
};

export const lookRoutes = new Hono<AppEnv>()
  .get('/look/chapel/:release', guard('GET /v1/look/chapel/:release'), listing)
  .get('/look/chapel/:release/:file', guard('GET /v1/look/chapel/:release/:file'), (c) => serve(c, null))
  .get('/look/chapel/:release/:dir/:file', guard('GET /v1/look/chapel/:release/:dir/:file'), (c) =>
    serve(c, c.req.param('dir')),
  );
