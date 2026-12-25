// /v1/photos/nets (API.md §11.32): the weights of a network of the owner's own that Photos runs (Supercell,
// frontend/lab/engine/net-super-store.js), kept in the private bucket under nets/<release>/ and read by the
// owner's phone only, which keeps them. They are private, unlike Anvil's, which are files of the site.
// Read-only: a release is put in the bucket from outside the Worker. Any other name is not found, and
// nothing is listed.
import { Hono } from 'hono';
import { type AppEnv, guard } from '../../http/auth';
import { ApiError } from '../../http/errors';
import { serveFile } from '../library/file';

const RELEASE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const FILE = /^[a-z0-9][a-z0-9-]{0,31}\.bin$/;

/** A release's file in the bucket; null for any name a release does not hold. */
export const netFile = (release: string, file: string): string | null =>
  RELEASE.test(release) && FILE.test(file) ? `nets/${release}/${file}` : null;

export const netRoutes = new Hono<AppEnv>().get(
  '/photos/nets/:release/:file',
  guard('GET /v1/photos/nets/:release/:file'),
  (c) => {
    const key = netFile(c.req.param('release') ?? '', c.req.param('file') ?? '');
    if (!key) throw new ApiError('not_found');
    return serveFile(c, key, 'application/octet-stream');
  },
);
