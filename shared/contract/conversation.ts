// The P2 shapes: the conversation (API.md §2, §11.7), the change feed and live channel (§11.5, §11.6,
// §12), search and the mind's own routes (§11.8). Types only, like api.ts; wire format is snake_case;
// the vocabularies (change kinds, frames, apps, sources) are runtime data in feed.ts.
import type { Day, Id, JsonObject, Ms, Page } from './api';
import type { AppId, ChangeKind, MindUse, SearchSource } from './feed';
import type { RecallItem } from './mind-brief';

/** `off_record`: answered, never remembered, purged 7 days after its last message; `restored`: a
 * day's conversation given back from Recently deleted beside the fresh one its day began after the
 * delete (shared/contract/held.ts). A deleted thread is never sent as a Thread. */
export type ThreadKind = 'daily' | 'muse' | 'imported' | 'off_record' | 'restored';
export type ThreadStatus = 'open' | 'filed';

export interface Thread {
  id: Id;
  day: Day;
  kind: ThreadKind;
  status: ThreadStatus;
  title: string | null;
  title_source: 'auto' | 'mind' | 'owner' | null;
  summary: string | null;
  continues: Id | null;
  message_count: number;
  started_at: Ms;
  updated_at: Ms;
  filed_at: Ms | null;
  /** When the prune pass purges it (only off the record, 7 days after its last message); `topic`:
   * what the menu files it under (the mind's `thread.file`), or none. */
  purge_at: Ms | null;
  topic: string | null;
}

/** A month that has a book (GET /v1/threads/months): what is in it, for its place in Past days and on the shelf. Nothing
 * held is counted (deleted, off the record). */
export interface ThreadMonth {
  /** `YYYY-MM`, by the conversations' own days. */
  month: string;
  conversations: number;
  days: number;
  messages: number;
}
/** Newest first. */
export interface ThreadMonthsResponse {
  items: ThreadMonth[];
}

export type MessageAuthor = 'owner' | 'mind' | 'muse' | 'system';
export type MessageOrigin = 'owner_device' | 'mind' | 'system' | 'muse' | 'import' | 'night'; // night: its report
export type MessageKind = 'text' | 'voice' | 'progress' | 'card' | 'question' | 'error';

/** The one action chip a mind reply may carry in `meta.chip` (API.md §11.7 rule 7). Tapping it
 * runs the device verb `app.open` with `{app, path}`. */
export interface Chip {
  label: string;
  app: AppId;
  path: string;
}

/** A file on a message (HOME.md §4.6; limits in files.ts). */
export interface Attachment {
  /** `file:<id>`; the bytes are `GET /v1/files/<id>`. */
  ref: string;
  name: string;
  type: string; // its media type, as uploaded
  bytes: number;
  /** A voice memo's length in seconds, as the phone recorded it. */
  seconds?: number;
  /** A voice memo's words, transcribed by the Worker, when it could. */
  text?: string;
}

export interface Message {
  seq: number;
  id: Id;
  thread_id: Id;
  author: MessageAuthor;
  origin: MessageOrigin;
  kind: MessageKind;
  body: string;
  meta: JsonObject | null;
  attachments: Attachment[];
  reply_to: Id | null;
  created_at: Ms;
  delivered_at: Ms | null;
  acked_at: Ms | null;
  answered_at: Ms | null;
}

/** PUT /v1/messages/:id. `thread_id: 'system'` only for night/reflex error posts (mind Finding 1);
 * an id only names one off the record (device, mind:chat). `mention`: "@muse …" (work.ts `Mention`). */
export interface PutMessageRequest {
  body: string;
  kind?: MessageKind;
  meta?: JsonObject;
  reply_to?: Id;
  thread_id?: 'system' | Id;
  mention?: 'muse';
}

export interface PatchMessageRequest {
  body?: string;
  meta?: JsonObject;
}

/** `PUT /v1/threads/:id/title`: the owner's name, up to 60 characters; empty gives naming back. */
export interface ThreadTitleRequest {
  title: string;
}
export interface PatchThreadRequest {
  title?: string;
  summary?: string;
}

export interface TodayResponse {
  thread: Thread | null;
  messages: Message[];
  seq: number;
  day: Day;
}

export type ThreadsPage = Page<Thread>;
export type MessagesPage = Page<Message>;

/** One hit from any search source. `score` is comparable across sources (rank fusion). */
export interface SearchHit {
  source: SearchSource;
  ref: string;
  snippet: string;
  at: Ms;
  score: number;
  thread_id?: Id;
  provenance?: 'owner' | 'observed' | 'outside'; // MEMORY.md §6 M11: a message is the owner's words or not
}

export interface SearchResponse {
  items: SearchHit[];
}

// --- the change feed and the live channel ------------------------------------------------------

export interface Change {
  seq: number;
  kind: ChangeKind;
  ref: string | null;
  at: Ms;
}

export interface ChangesResponse {
  items: Change[];
  next_after: number;
  more: boolean;
}

export interface LiveTicket {
  ticket: string;
  expires_at: Ms;
}

/** server → client frames. `v` is the protocol version (feed.ts LIVE_PROTOCOL). */
export type LiveFrame =
  | { t: 'hello'; v: number; seq: number; min_client: number }
  | { t: 'changed'; seq: number; kinds: ChangeKind[] }
  | { t: 'typing'; who: 'mind'; until: Ms }
  | { t: 'bye'; code: 'session_revoked' };

export type LiveSignal = 'day_closed' | 'stop';

export interface LiveEvent {
  type: 'proposal.decided' | 'work.done' | 'verb.result' | 'deploy.result' | 'watch.fired';
  ref: string;
  at: Ms;
  kind?: string; why?: string | null; note?: string | null; // watch.fired: the watch's own (watches.ts)
}

export interface LiveWaitResponse {
  seq: number;
  changed: boolean;
  kinds: ChangeKind[];
  /** Each with up to 10 memories that match it (`recall`, mind-brief.ts), when the search was back in time. */
  messages: (Message & { recall?: RecallItem[] })[];
  events: LiveEvent[];
  signals: LiveSignal[];
  /** The conversations off the record among `messages`: answer them, remember nothing from them. */
  off_record?: Id[];
}

// --- the mind ----------------------------------------------------------------------------------

export type MindRole = 'chat' | 'night' | 'reflex';
export type MindState = 'working' | 'listening' | 'stopping' | 'limited';

export type { BriefRequest, BriefResponse, RecallItem } from './mind-brief';

export interface MindStatusRequest {
  state: MindState;
  thread_id?: Id;
  note?: string;
  /** The working card (HOME.md §4.13): its title and chips (feed.ts); MindPresence.title_at: when given. */
  title?: string;
  using?: MindUse[];
  error?: string;
  /** `working`: the owner messages th got for this session and handed to the model (a take's or a
   * claimed briefing's). Only these count as acknowledged; a report without them acknowledges
   * nothing, so a hand-out lost on the way is handed out again (RUNTIME.md §4.5). */
  ack?: Id[];
}

export interface MindNoteRequest {
  id: Id;
  thread_id?: Id;
  body: string;
  open_items: { text: string; ref?: string }[];
}

export interface TaintRequest {
  source: string;
  ref_kind?: 'url' | 'file' | 'comment';
}

/** POST /v1/mind/night (RUNTIME.md §12): the run's progress for a closed `day`. `through` closes
 * every open step up to `step`; `cursor` saves where a step with a cursor got to (night.ts);
 * `partial` (with `done`) records the steps the hard stop cut as skipped. */
export interface MindNightRequest {
  day: Day;
  action: 'start' | 'step_done' | 'through' | 'cursor' | 'done';
  step?: number;
  cursor?: string;
  partial?: boolean;
}

export interface MindNightResponse {
  /** The first step not finished yet, in the run's order (NIGHT_ORDER), or NIGHT_END once the run
   * is done; steps of a later phase, and the Sunday step on another day, are skipped on the way. */
  resume_from: number;
  done: boolean;
  /** The cursor saved for `resume_from`, if that step keeps one. */
  cursor: string | null;
  /** Steps recorded as skipped so far (not built yet, not Sunday, or cut by the hard stop). */
  skipped: number[];
}

/** One session note, as `GET /v1/mind/day/:day?part=notes` lists them (without its session's id). */
export interface SessionNote {
  id: Id;
  role: MindRole;
  thread_id: Id | null;
  created_at: Ms;
  body: string;
  open_items: { text: string; ref?: string }[];
}

/** `GET /v1/mind/day/:day?part=stats`: deterministic counts for the night's input. */
export interface DayStats {
  day: Day;
  /** When the day was open: from the roll that opened it to the one that closed it. */
  from: Ms;
  to: Ms;
  messages: number;
  owner: number;
  mind: number;
  system: number;
  muse: number;
  ledger: number;
  notes: number;
}

export interface PendingResponse {
  unanswered: Id[];
  stop: boolean;
  day_closed: boolean;
  limited: boolean;
  idle_min: number;
  idle_cutoff_min: number;
  /** A night session that read songs' tags (the Worker's own record, MUSIC.md §10.5): the
   * PreToolUse hook closes the web to it. Always false for chat and reflex. */
  songs: boolean;
}

/** Why a reply hasn't come (MindPresence.why, RUNTIME.md §9): the plan's usage limit (`usage`),
 * another API error in a turn (`error`), the platform refused the wake (`refused`, a 429), no
 * session took the wake (`unclaimed`), the chat's 20 wakes an hour (`cap`), or a session took the
 * message and stopped before answering, its retries used (`retries`). */
export type MindWhy = 'usage' | 'error' | 'refused' | 'unclaimed' | 'cap' | 'retries';

/** What the phone shows about the mind (setting `mind.status` + the open wake). `unconfigured`
 * = the mind-chat task is not connected yet (ROUTINE_CHAT_URL is `none`). */
export interface MindPresence {
  state: MindState | 'asleep' | 'waking' | 'failed' | 'unconfigured';
  note: string | null;
  since: Ms | null;
  title?: string | null;
  using?: MindUse[];
  title_at?: Ms | null;
  /** `limited` and `failed`: why, when the Worker tries again (null: not known), and which try that
   * will be for the owner's waiting message (1 = the first; null when none waits). */
  why?: MindWhy | null;
  retry_at?: Ms | null;
  attempt?: number | null;
}

export interface WakeItem {
  id: Id;
  at: Ms;
  role: MindRole;
  reason: string;
  status: 'fired' | 'claimed' | 'ended' | 'unclaimed' | 'failed';
  fired_at: Ms | null;
  claimed_at: Ms | null;
  /** The fire's HTTP status (0: no answer) and why it failed (`http_401`, `timeout`, `network`). */
  fire_status: number | null;
  fire_error: string | null;
  first_reply_at: Ms | null; // the session's first reply to an owner message (B5)
}
