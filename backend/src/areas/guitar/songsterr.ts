// Songsterr, as the old Worker served it to the ported Guitar app (the old repo's backend/songsterr.js;
// revision extraction adapted from songsterr-downloader, MIT, notice in frontend/guitar/licenses/).
// Owner ruling 2026-10-28: the owner has Songsterr's written permission for this project. Search, a
// song's tracks, and the chosen tracks' revisions, each checked. Since 2026-12 the song page answers
// servers with a bot check, so a song's tracks come from /api/meta/<songId> (the same fields the page
// state held), never from the page.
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
// The image is a path segment of the CDN URL: letters, digits, _ - and dots, never "..".
const validImage = (s: unknown): s is string => typeof s === 'string' && /^[\w.-]{1,160}$/.test(s) && !s.includes('..');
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
  const parsed = parseJSON(await text(`${SITE}/api/search?pattern=${encodeURIComponent(q)}&size=30`)) as Obj;
  // /api/search wraps its results in {records}; the older /api/songs answered a bare array.
  const result = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.records) ? parsed.records : null;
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

/** A song's latest revision from /api/meta/<songId>; each missing part is named, so the app says what broke. */
export function parseMeta(m: Obj, songId: number): Meta {
  const changed = (what: string) => new SourceError(`Songsterr sent this song without its ${what}. Try again later.`);
  if (!m || typeof m !== 'object' || Array.isArray(m)) throw changed('details');
  if (m.songId != null && m.songId !== songId) throw new SourceError(WORDS.notFound, 404);
  if (m.isRestricted || m.isBlocked || m.isPublished === false) throw new SourceError(WORDS.notFound, 404);
  if (!validId(m.revisionId)) throw changed('revision');
  if (!validImage(m.image)) throw changed('tab address');
  if (!Array.isArray(m.tracks) || !m.tracks.length || m.tracks.length > 128) throw changed('tracks');
  const tracks = (m.tracks as Obj[])
    .map((t, i) => (t && typeof t === 'object' ? track(t, i) : null))
    .filter((t): t is ReturnType<typeof track> => !!t && t.partId >= 0 && Number.isInteger(t.instrumentId));
  if (!tracks.length) throw new SourceError('No usable tracks in this Songsterr version.');
  return {
    songId,
    revisionId: m.revisionId,
    image: m.image,
    title: String(m.title || 'Song').slice(0, 300),
    artist: String(m.artist || 'Unknown Artist').slice(0, 200),
    tracks,
  };
}

export async function getSong(songId: number): Promise<Meta> {
  if (!validId(songId)) throw new SourceError('Invalid song.', 400);
  return parseMeta(parseJSON(await text(`${SITE}/api/meta/${songId}`)) as Obj, songId);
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
