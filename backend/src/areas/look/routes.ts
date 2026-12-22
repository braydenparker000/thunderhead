// /v1/look/chapel (API.md §11.31): the look Worlds Without Number's room, its light, its materials and
// each place's pictures (frontend/worlds/), about 55 MB a release, kept in the private bucket under
// chapel/<release>/ (the folder of the look it replaced, Evening Chapel, whose releases stand beside it)
// and read by the owner's phone only, which keeps them (frontend/worlds/assets.js). Read-only: a release
// is put in the bucket from outside the Worker. Only a release's own shapes are served, scene.json and
// live.json at its top and room/, still/, video/ and sprites/ files of known kinds; any other name is not
// found, and nothing is listed.
import { Hono } from 'hono';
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

const serve = (c: Parameters<typeof serveFile>[0], dir: string | null) => {
  const f = chapelFile(c.req.param('release') ?? '', dir, c.req.param('file') ?? '');
  if (!f) throw new ApiError('not_found');
  return serveFile(c, f.key, f.type);
};

export const lookRoutes = new Hono<AppEnv>()
  .get('/look/chapel/:release/:file', guard('GET /v1/look/chapel/:release/:file'), (c) => serve(c, null))
  .get('/look/chapel/:release/:dir/:file', guard('GET /v1/look/chapel/:release/:dir/:file'), (c) =>
    serve(c, c.req.param('dir')),
  );
