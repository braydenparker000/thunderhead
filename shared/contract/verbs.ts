// Verbs: the actions the mind may ask for, as data with runtime schemas (API.md §11.11). One
// entry per verb, versioned by `schema`, so the Worker validates args and results, the phone
// looks up its executor, `th help` lists them and CONTRACT.md documents them from the same
// source. A phone that does not know a verb (or its schema version) reports `unsupported_verb`;
// nothing breaks while new verbs ship. Each verb names its standing-permission class (`permit`,
// permits.ts) and, by hand, its floor; a floor's verbs are ask-first and need an approved card.
// `side` says who runs it: the Worker, inside the commit that queues it (done at once, its undo
// stored on the ledger row, backend/src/areas/verbs/worker.ts), or a phone. A phone verb whose
// state lives in an app that may be closed (the play queue, the player's ratings, Podcasts' shows
// and Up Next) is an `intent`: it waits for that app to open and apply it (API.md §11.11,
// "Pending intents").
import * as z from 'zod/mini';
import { APP_IDS } from './feed.ts';
import type { VerbSpec } from './verb-spec.ts';
import { APP_VERBS } from './verbs-apps.ts';
import { ISLAND_VERBS } from './verbs-island.ts';
import { MIND_VERBS } from './verbs-mind.ts';
import { MUSIC_VERBS } from './verbs-music.ts';
import { PODCAST_VERBS } from './verbs-podcasts.ts';
import { SHELL_VERBS } from './verbs-shell.ts';
import { WATCH_VERBS } from './watches.ts';

export type { VerbSpec, VerbVersion } from './verb-spec.ts';
export { LAW8_TOPICS, law8Topic } from './verb-spec.ts';
export { PLAN_SECTIONS_MAX, SHORTLIST_MAX } from './verbs-apps.ts';
export { ISLAND_LINE_MAX } from './verbs-island.ts';
export { PLAY_MAX } from './verbs-music.ts';
export { PINNABLE_TILES, PINS_MAX, SNOOZE_DURING, SNOOZE_RULES_MAX } from './verbs-shell.ts';

const path = z.string().check(z.minLength(1), z.maxLength(200), z.regex(/^\/[A-Za-z0-9._~!$&'()*+,;=:@/?#%-]*$/));
const mode = z.enum(['auto', 'day', 'night']);

/** Every verb, in the order `th help` and CONTRACT.md list them; each app's in its own file. */
export const VERBS = {
  'app.open': {
    app: 'shell',
    class: 'reversible',
    // The owner's tap on a reply chip, or the mind's own call when the owner asked it to open
    // something (owner, 2026-12-11); filed with what the mind puts in front of the owner.
    permit: 'tiles',
    side: 'phone',
    queueable: true,
    undo: 'none',
    versions: {
      1: {
        args: z.object({ app: z.enum(APP_IDS as [string, ...string[]]), path }),
        result: z.object({}),
      },
    },
    what: 'open an app at a place',
    doc: "Opens an app at a place on the owner's phone: from a reply's action chip when the owner taps it, or queued by the mind when the owner asked it to open something (the next phone with home open runs it). Nothing to undo: the owner leaves the app as any other.",
  },
  ...MUSIC_VERBS,
  ...PODCAST_VERBS,
  ...SHELL_VERBS,
  ...APP_VERBS,
  ...ISLAND_VERBS,
  ...WATCH_VERBS,
  ...MIND_VERBS,
  'shell.appearance': {
    app: 'shell',
    class: 'reversible',
    // The theme is a setting (the top of Settings), so the mind changes it under `settings`.
    permit: 'settings',
    side: 'phone',
    queueable: true,
    undo: 'reported',
    versions: {
      1: {
        args: z.object({ mode }),
        result: z.object({ previous: mode }),
      },
    },
    what: "set the phone's look: auto, day or night",
    doc: "Sets the phone's appearance (auto, day or night). The phone reports the previous mode as the undo.",
  },
} as const satisfies Record<string, VerbSpec>;

export type VerbName = keyof typeof VERBS;

export function verbSpec(name: string): VerbSpec | null {
  return Object.hasOwn(VERBS, name) ? (VERBS as Record<string, VerbSpec>)[name] : null;
}

/** The newest schema version of a verb. */
export function latestVersion(spec: VerbSpec): number {
  return Math.max(...Object.keys(spec.versions).map(Number));
}
