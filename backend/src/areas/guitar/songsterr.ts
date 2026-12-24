// Songsterr, as the old Worker served it to the ported Guitar app (the old repo's backend/songsterr.js;
// page and revision extraction adapted from songsterr-downloader, MIT, notice in
// frontend/guitar/licenses/). Owner ruling 2026-10-28: the owner has Songsterr's written permission
// for this project. Search, a song's tracks, and the chosen tracks' revisions, each checked.
//
// Since 2026-12: uses Songsterr's documented API endpoints (/api/search and /api/revision/) instead
// of scraping the song HTML page. The search API returns revisionId per song, and the revision API
// returns the CDN image hash and tracks — no HTML parsing needed. The old parseMeta path is kept as
// a last-resort fallback.
import { get, SourceError } from './upstream';

const SITE = 'https://www.songsterr.com';
const CDNS = ['https://dqsljvtekg760.cloudfront.net', 'https://d3d3l6a6rcgkaf.cloudfront.net'];
const LIMIT = 6 * 1024 * 1024;
const WORDS = {
  unreachable: "Couldn't reach Songsterr. Please try again.",
  unavailable: 'Songsterr is unavailable. Please try again.',
  notFound: 'This Songsterr version is unavailable. Try another result.',
  tooLarge: 'This tab is too large. Try a shorter Songsterr version.',
  slow: 'Songsterr took too long. Please try again.',
};
type Obj = Record<string, unknown>;
const validId = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) > 0;
export const songUrl = (id: number) => `${SITE}/a/wsa/song-tab-s${id}`;

export function trackKind(t: Obj): string {
  const i = t.instrumentId as number;
  if (t.isDrums || i === 1024) return 'drums';
  if (t.isBassGuitar || (i >= 32 && i <= 39)) return 'bass';
  if (t.isGuitar || (i >= 24 && i <= 31)) return 'guitar';
  return 'other';
}
const track = (t: Obj, index: number) => ({
  partId: typeof t.partId === 'number' ? t.partId : index,
  instrumentId: t.instrumentId,
  name: String(t.name || t.title || t.instrument || 'Track').slice(0, 200),
  instrument: String(t.instrument || '').slice(0, 120),
  kind: trackKind(t),
  tuning: t.tuning,
  isDrums: !!t.isDrums,
});
const text = async (url: string) =>
  new TextDecoder().decode(
    (await get(url, { limit: LIMIT, accept: 'application/json,text/html', words: WORDS })).bytes,
  );
const json = async (url: string) =>
  new TextDecoder().decode((await get(url, { limit: LIMIT, accept: 'application/json', words: WORDS })).bytes);
function parseJSON(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    throw new SourceError('Songsterr returned invalid data. Try another version.');
  }
}

export async function searchSongs(query: string) {
  const q = query.trim();
  if (q.length < 2 || q.length > 160) throw new SourceError('Enter a song or artist (2–160 characters).', 400);
  // Use the documented /api/search endpoint (Songsterr's OpenAPI spec). The old /api/songs redirects
  // here. The new endpoint returns revisionId per song, which lets getSong use the revision API
  // directly instead of scraping the HTML page.
  const raw = await text(`${SITE}/api/search?pattern=${encodeURIComponent(q)}&size=30`);
  const parsed = parseJSON(raw) as Obj;
  // The /api/search response wraps results in a {records:[...]} object; the old /api/songs returned a
  // bare array. Accept both.
  const result = Array.isArray(parsed)
    ? parsed
    : Array.isArray((parsed as Obj).records)
      ? (parsed as Obj).records
      : null;
  if (!result) throw new SourceError('Songsterr returned invalid search results.');
  const seen = new Set<number>();
  return (result as Obj[])
    .filter(
      (s) => validId(s.songId) && typeof s.title === 'string' && typeof s.artist === 'string' && s.hasPlayer !== false,
    )
    .filter((s) => {
      if (seen.has(s.songId as number)) return false;
      seen.add(s.songId as number);
      return true;
    })
    .slice(0, 30)
    .map((s) => ({
      songId: s.songId,
      revisionId: validId(s.revisionId) ? s.revisionId : undefined,
      url: songUrl(s.songId as number),
      title: (s.title as string).slice(0, 300),
      artist: (s.artist as string).slice(0, 200),
      tracks: Array.isArray(s.tracks) ? (s.tracks as Obj[]).slice(0, 128).map(track) : [],
    }));
}

export interface Meta {
  songId: number;
  revisionId: number;
  image: string;
  title: string;
  artist: string;
  tracks: ReturnType<typeof track>[];
}

/** Build Meta from the /api/revision/ JSON (the CDN image hash and tracks live here). */
function parseRevisionAPI(data: Obj, songId: number): Meta {
  const unavailable = () => new SourceError('This Songsterr version is unavailable. Try another result.', 404);
  if (!data || !validId(data.revisionId) || !/^[\w-]{1,160}$/.test(String(data.image ?? ''))) throw unavailable();
  const rawTracks = data.tracks as Obj[] | undefined;
  if (!Array.isArray(rawTracks) || !rawTracks.length || rawTracks.length > 128) throw unavailable();
  if (data.isRestricted || data.isBlocked || data.isPublished === false) throw unavailable();
  const tracks = rawTracks.map((t, i) => track(t, i)).filter((t) => Number.isInteger(t.instrumentId));
  if (!tracks.length) throw new SourceError('No usable tracks in this Songsterr version.');
  return {
    songId,
    revisionId: data.revisionId as number,
    image: data.image as string,
    title: String(data.title || data.name || 'Song').slice(0, 300),
    artist: String(data.artist || data.artistName || 'Unknown Artist').slice(0, 200),
    tracks,
  };
}

/** Fetch a song's metadata from the /api/revision/ endpoint. Needs revisionId. */
async function getSongViaRevisionAPI(songId: number, revisionId: number): Promise<Meta> {
  const raw = await json(`${SITE}/api/revision/${revisionId}`);
  return parseRevisionAPI(parseJSON(raw) as Obj, songId);
}

/** Legacy: parse a song's metadata from its HTML page (the <script id="state"> element). */
export function parseMeta(html: string, songId: number): Meta {
  // Try the known state element patterns: id="state", id="__NEXT_DATA__", or a bare JSON state.
  const state =
    html.match(/<script\b[^>]*\bid\s*=\s*["']state["'][^>]*>([\s\S]*?)<\/script\s*>/i) ||
    html.match(/<script\b[^>]*\bid\s*=\s*["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script\s*>/i);
  if (!state) throw new SourceError('Songsterr returned an invalid song page. Try another version.');
  const parsed = parseJSON(state[1]) as Obj;
  // Try multiple JSON structures: {meta:{current:...}}, {props:{pageProps:...}}, {data:{meta:{current:...}}}, or {part:...}.
  const m =
    (parsed as { meta?: { current?: Obj } })?.meta?.current ||
    (parsed as { data?: { meta?: { current?: Obj } } })?.data?.meta?.current ||
    (parsed as { props?: { pageProps?: Obj } })?.props?.pageProps ||
    (parsed as { part?: Obj })?.part;
  const unavailable = () => new SourceError('This Songsterr version is unavailable. Try another result.', 404);
  if (
    !m ||
    m.songId !== songId ||
    !validId(m.revisionId) ||
    !/^[\w-]{1,160}$/.test(String(m.image)) ||
    !Array.isArray(m.tracks) ||
    !m.tracks.length ||
    m.tracks.length > 128
  )
    throw unavailable();
  if (m.isRestricted || m.isBlocked || m.isPublished === false) throw unavailable();
  const tracks = (m.tracks as Obj[])
    .map((t, i) => track(t, i))
    .filter((t) => (t.partId as number) >= 0 && Number.isInteger(t.instrumentId));
  if (!tracks.length) throw new SourceError('No usable tracks in this Songsterr version.');
  return {
    songId,
    revisionId: m.revisionId as number,
    image: m.image as string,
    title: String(m.title || 'Song').slice(0, 300),
    artist: String(m.artist || 'Unknown Artist').slice(0, 200),
    tracks,
  };
}

/** Get a song's metadata. Prefers the revision API (no HTML scraping); falls back to the page. */
export async function getSong(songId: number, revisionId?: number): Promise<Meta> {
  if (!validId(songId)) throw new SourceError('Invalid song.', 400);
  // Fast path: if the caller already knows the revisionId (from search results), go straight to the
  // revision API — no HTML page fetch, no scraping.
  if (validId(revisionId)) {
    try {
      return await getSongViaRevisionAPI(songId, revisionId);
    } catch {
      // Fall through to the page-based path.
    }
  }
  // Legacy path: fetch the HTML song page, parse the state, and if that has a revisionId try the
  // revision API for the image hash and tracks (the HTML page may have changed its structure).
  try {
    const html = await text(songUrl(songId));
    try {
      return parseMeta(html, songId);
    } catch {
      // parseMeta failed — the page structure may have changed. Try to extract just the revisionId
      // from the page source (regex, like songsterr-downloader does as a fallback).
      const rid = html.match(/"revisionId"\s*:\s*(\d+)/)?.[1];
      if (rid) {
        try {
          return await getSongViaRevisionAPI(songId, Number(rid));
        } catch {
          // Fall through.
        }
      }
      throw new SourceError('This Songsterr version is unavailable. Try another result.', 404);
    }
  } catch (e) {
    if ((e as SourceError).status === 400) throw e;
    throw e;
  }
}

export function validateRevision(r: Obj, meta: Meta, partId: number): Obj {
  const bad = () => new SourceError("Couldn't generate this tab. Try another Songsterr version.");
  const measures = r?.measures as Obj[] | undefined;
  if (
    !r ||
    !Array.isArray(measures) ||
    !measures.length ||
    measures.length > 2000 ||
    (r.songId != null && r.songId !== meta.songId) ||
    (r.revisionId != null && r.revisionId !== meta.revisionId) ||
    (r.partId != null && r.partId !== partId)
  )
    throw bad();
  const ok = measures.every((m) => {
    const voices = m?.voices as Obj[] | undefined;
    return (
      Array.isArray(voices) &&
      voices.length <= 8 &&
      voices.every((v) => {
        const beats = v?.beats as Obj[] | undefined;
        return (
          v &&
          (v.rest || Array.isArray(beats)) &&
          (!beats ||
            (beats.length <= 512 &&
              beats.every((b) => b && (!b.notes || (Array.isArray(b.notes) && b.notes.length <= 64)))))
        );
      })
    );
  });
  if (!ok) throw bad();
  return r;
}

/** The chosen tracks' revisions, three at a time, never a partial selection. */
export async function getRevisions(meta: Meta, selected: Meta['tracks']) {
  const revisions: { trackMeta: Meta['tracks'][number]; revision: Obj }[] = [];
  let total = 0;
  for (let start = 0; start < selected.length; start += 3) {
    const group = await Promise.all(
      selected.slice(start, start + 3).map(async (t) => {
        let raw = '';
        for (let i = 0; i < CDNS.length; i++) {
          try {
            raw = await text(`${CDNS[i]}/${meta.songId}/${meta.revisionId}/${meta.image}/${t.partId}.json`);
            break;
          } catch (e) {
            if ((e as SourceError).status !== 404 || i === CDNS.length - 1) throw e;
          }
        }
        total += raw.length;
        if (total > 12 * 1024 * 1024) throw new SourceError('This tab is too large. Choose fewer tracks.', 413);
        return { trackMeta: t, revision: validateRevision(parseJSON(raw) as Obj, meta, t.partId as number) };
      }),
    );
    revisions.push(...group);
  }
  return revisions;
}
