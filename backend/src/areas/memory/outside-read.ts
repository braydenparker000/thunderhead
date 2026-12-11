// Whether a memory read may carry outside text (MEMORY.md §6 M11f, kept.ts): always for the
// device; for a mind session when it asked (`outside=1`). Asking marks nothing (owner, 2026-12-11:
// the session is no longer marked tainted for it). The routes: GET /v1/search, /v1/memory/facts,
// /day-notes and /open-threads (a fact's detail decides in Core, where its cited day notes are).
import type { Context } from 'hono';
import type { AppEnv } from '../../http/auth';
import { callerOf } from '../../http/caller';

/** The read asked for outside text (`outside=1` or `true`). */
export const askedOutside = (c: Context<AppEnv>) => ['1', 'true'].includes(c.req.query('outside') ?? '');

/** True when outside text may be served as it is: to the device, or a mind that asked. */
export function servesOutside(c: Context<AppEnv>): boolean {
  return callerOf(c).who === 'D' || askedOutside(c);
}

/** The answer as this caller may have it: `keep` maps a row to its kept-back form. */
export async function served<T extends { provenance?: string | null }>(
  c: Context<AppEnv>,
  items: T[],
  keep: (t: T) => T,
): Promise<T[]> {
  return servesOutside(c) ? items : items.map(keep);
}
