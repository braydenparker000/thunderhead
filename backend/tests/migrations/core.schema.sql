CREATE TABLE _migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  applied_at INTEGER NOT NULL,
  bookmark TEXT
);

CREATE TABLE backups (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  class TEXT NOT NULL,
  state TEXT NOT NULL,
  job_id TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  rows INTEGER NOT NULL DEFAULT 0,
  bytes INTEGER NOT NULL DEFAULT 0,
  parts INTEGER NOT NULL DEFAULT 0,
  manifest_key TEXT
  ) WITHOUT ROWID;

CREATE INDEX backups_done ON backups (state, finished_at);

CREATE TABLE calendar_events (
  feed TEXT NOT NULL,
  uid TEXT NOT NULL,
  start INTEGER NOT NULL,
  end INTEGER NOT NULL,
  all_day INTEGER NOT NULL,
  title TEXT NOT NULL,
  location TEXT,
  source TEXT NOT NULL,
  PRIMARY KEY (feed, uid, start)
  ) WITHOUT ROWID;

CREATE INDEX calendar_events_start ON calendar_events (start);

CREATE TABLE calendar_feeds (
  feed TEXT PRIMARY KEY,
  checked_at INTEGER NOT NULL,
  ok_at INTEGER,
  failing_since INTEGER,
  error TEXT,
  hash TEXT,
  n INTEGER NOT NULL DEFAULT 0
  ) WITHOUT ROWID;

CREATE TABLE changes (
  seq INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  ref TEXT,
  at INTEGER NOT NULL
  );

CREATE TABLE checkins (
  day TEXT NOT NULL,
  slot TEXT NOT NULL,
  due_at INTEGER NOT NULL,
  at INTEGER NOT NULL,
  fired_at INTEGER,
  wake_id TEXT,
  session_id TEXT,
  outcome TEXT NOT NULL,
  why TEXT,
  message_id TEXT,
  ended_at INTEGER,
  PRIMARY KEY (day, slot)
  ) WITHOUT ROWID;

CREATE INDEX checkins_wake ON checkins (wake_id) WHERE wake_id IS NOT NULL;

CREATE TABLE day_notes (
  seq INTEGER PRIMARY KEY,
  day TEXT NOT NULL UNIQUE,
  summary TEXT NOT NULL,
  decisions_json TEXT,
  stats_json TEXT,
  importance INTEGER NOT NULL,
  written_by TEXT NOT NULL,
  version INTEGER NOT NULL,
  written_at INTEGER NOT NULL
  , provenance TEXT, voice TEXT);

CREATE VIRTUAL TABLE day_notes_fts USING fts5 (summary, content = 'day_notes', content_rowid = 'seq', tokenize = 'unicode61 remove_diacritics 2');

CREATE TABLE 'day_notes_fts_config'(k PRIMARY KEY, v) WITHOUT ROWID;

CREATE TABLE 'day_notes_fts_data'(id INTEGER PRIMARY KEY, block BLOB);

CREATE TABLE 'day_notes_fts_docsize'(id INTEGER PRIMARY KEY, sz BLOB);

CREATE TABLE 'day_notes_fts_idx'(segid, term, pgno, PRIMARY KEY(segid, term)) WITHOUT ROWID;

CREATE TABLE drills (
  month TEXT PRIMARY KEY,
  backup_date TEXT NOT NULL,
  state TEXT NOT NULL,
  job_id TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  report_key TEXT,
  problems INTEGER NOT NULL DEFAULT 0
  , classes TEXT) WITHOUT ROWID;

CREATE TABLE errors (
  fingerprint TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  route TEXT,
  code TEXT NOT NULL,
  message TEXT NOT NULL,
  count INTEGER NOT NULL,
  first_at INTEGER NOT NULL,
  last_at INTEGER NOT NULL,
  last_build INTEGER,
  resolved_at INTEGER
  ) WITHOUT ROWID;

CREATE TABLE eval_runs (
  id TEXT PRIMARY KEY,
  at INTEGER NOT NULL,
  suite TEXT NOT NULL,
  git_sha TEXT NOT NULL,
  n INTEGER NOT NULL,
  passed INTEGER NOT NULL,
  score REAL NOT NULL,
  failures_json TEXT NOT NULL,
  skipped_json TEXT NOT NULL,
  judged INTEGER NOT NULL DEFAULT 0,
  session_id TEXT,
  req_sha256 TEXT
  ) WITHOUT ROWID;

CREATE INDEX eval_runs_suite ON eval_runs (suite, at);

CREATE TABLE exports (
  id TEXT PRIMARY KEY,
  state TEXT NOT NULL,
  job_id TEXT NOT NULL,
  session_id TEXT,
  created_at INTEGER NOT NULL,
  ready_at INTEGER,
  expires_at INTEGER,
  progress INTEGER NOT NULL DEFAULT 0,
  bytes INTEGER NOT NULL DEFAULT 0,
  files_json TEXT NOT NULL DEFAULT '[]'
  ) WITHOUT ROWID;

CREATE TABLE fact_tombstones (
  id TEXT PRIMARY KEY,
  lineage_id TEXT NOT NULL,
  forgotten_at INTEGER NOT NULL
  ) WITHOUT ROWID;

CREATE TABLE facts (
  seq INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,
  about TEXT NOT NULL,
  subject TEXT,
  text TEXT NOT NULL,
  tags_json TEXT,
  source TEXT NOT NULL,
  confidence REAL NOT NULL,
  evidence_json TEXT NOT NULL,
  valid_from INTEGER,
  valid_to INTEGER,
  recorded_at INTEGER NOT NULL,
  superseded_at INTEGER,
  superseded_by TEXT,
  last_confirmed INTEGER NOT NULL,
  sensitivity INTEGER NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0,
  may_raise INTEGER NOT NULL DEFAULT 1,
  written_by TEXT NOT NULL,
  ledger_id TEXT,
  lineage_id TEXT NOT NULL
  , provenance TEXT);

CREATE INDEX facts_current ON facts (kind) WHERE superseded_at IS NULL;

CREATE VIRTUAL TABLE facts_fts USING fts5 (text, subject, content = 'facts', content_rowid = 'seq', tokenize = 'unicode61 remove_diacritics 2');

CREATE TABLE 'facts_fts_config'(k PRIMARY KEY, v) WITHOUT ROWID;

CREATE TABLE 'facts_fts_data'(id INTEGER PRIMARY KEY, block BLOB);

CREATE TABLE 'facts_fts_docsize'(id INTEGER PRIMARY KEY, sz BLOB);

CREATE TABLE 'facts_fts_idx'(segid, term, pgno, PRIMARY KEY(segid, term)) WITHOUT ROWID;

CREATE INDEX facts_lineage ON facts (lineage_id);

CREATE INDEX facts_outside ON facts (recorded_at) WHERE provenance = 'outside' AND superseded_at IS NULL;

CREATE TABLE files (
  id TEXT PRIMARY KEY,
  key TEXT NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  seconds REAL,
  text TEXT,
  uploaded_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  message_id TEXT
  ) WITHOUT ROWID;

CREATE TABLE guitar_progress (
  key TEXT PRIMARY KEY,
  body TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  synced_at INTEGER NOT NULL
  ) WITHOUT ROWID;

CREATE INDEX guitar_progress_synced ON guitar_progress (synced_at);

CREATE TABLE import_items (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  dataset TEXT NOT NULL,
  key TEXT NOT NULL,
  body_json TEXT NOT NULL,
  converted_at INTEGER
  ) WITHOUT ROWID;

CREATE TABLE imports (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  dataset TEXT NOT NULL,
  r2_prefix TEXT NOT NULL,
  manifest_json TEXT,
  state TEXT NOT NULL,
  counts_json TEXT NOT NULL,
  report_json TEXT,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  run_id TEXT NOT NULL,
  job_id TEXT,
  last_error TEXT
  ) WITHOUT ROWID;

CREATE INDEX imports_run ON imports (run_id, dataset);

CREATE TABLE issue_notes (
  issue_id TEXT NOT NULL,
  id TEXT NOT NULL,
  at INTEGER NOT NULL,
  by TEXT NOT NULL,
  text TEXT NOT NULL,
  PRIMARY KEY (issue_id, id)
  ) WITHOUT ROWID;

CREATE TABLE issues (
  id TEXT PRIMARY KEY,
  at INTEGER NOT NULL,
  title TEXT NOT NULL,
  what TEXT NOT NULL,
  place TEXT,
  kind TEXT NOT NULL,
  origin TEXT NOT NULL,
  from_message_id TEXT,
  release TEXT,
  seen TEXT,
  state TEXT NOT NULL,
  done_at INTEGER,
  updated_at INTEGER NOT NULL,
  req_sha256 TEXT NOT NULL
  ) WITHOUT ROWID;

CREATE INDEX issues_state ON issues (state, at);

CREATE TABLE jobs (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  state TEXT NOT NULL,
  due_at INTEGER NOT NULL,
  payload_json TEXT NOT NULL,
  cursor_json TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  rows_written INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
  ) WITHOUT ROWID;

CREATE INDEX jobs_due ON jobs (due_at) WHERE state IN ('queued', 'running', 'paused');

CREATE TABLE leases (
  task TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  acquired_at INTEGER NOT NULL,
  renewed_at INTEGER NOT NULL
  ) WITHOUT ROWID;

CREATE TABLE ledger (
  seq INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  at INTEGER NOT NULL,
  actor TEXT NOT NULL,
  session_id TEXT,
  kind TEXT NOT NULL,
  what TEXT NOT NULL,
  why TEXT NOT NULL,
  ref TEXT,
  topic_key TEXT,
  undo_json TEXT,
  undoable INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  tainted INTEGER NOT NULL DEFAULT 0,
  proposal_id TEXT,
  op_json TEXT,
  verb_id TEXT,
  undone_at INTEGER,
  req_sha256 TEXT
  , permit TEXT);

CREATE INDEX ledger_at ON ledger (at);

CREATE TABLE live_tickets (
  hash TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
  ) WITHOUT ROWID;

CREATE TABLE messages (
  seq INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  thread_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  author TEXT NOT NULL,
  origin TEXT NOT NULL,
  kind TEXT NOT NULL,
  body TEXT NOT NULL,
  reply_to TEXT,
  meta_json TEXT,
  attachments_json TEXT,
  device_id TEXT,
  session_id TEXT,
  delivered_at INTEGER,
  acked_at INTEGER,
  answered_at INTEGER,
  req_sha256 TEXT
  , refires INTEGER NOT NULL DEFAULT 0);

CREATE VIRTUAL TABLE messages_fts USING fts5 (body, content = 'messages', content_rowid = 'seq', tokenize = 'unicode61 remove_diacritics 2');

CREATE TABLE 'messages_fts_config'(k PRIMARY KEY, v) WITHOUT ROWID;

CREATE TABLE 'messages_fts_data'(id INTEGER PRIMARY KEY, block BLOB);

CREATE TABLE 'messages_fts_docsize'(id INTEGER PRIMARY KEY, sz BLOB);

CREATE TABLE 'messages_fts_idx'(segid, term, pgno, PRIMARY KEY(segid, term)) WITHOUT ROWID;

CREATE INDEX messages_handed ON messages (delivered_at)
  WHERE author = 'owner' AND answered_at IS NULL AND acked_at IS NULL AND delivered_at IS NOT NULL;

CREATE INDEX messages_system ON messages (seq) WHERE author = 'system';

CREATE INDEX messages_thread_seq ON messages (thread_id, seq);

CREATE INDEX messages_waiting ON messages (seq) WHERE author = 'owner' AND answered_at IS NULL;

CREATE TABLE meter_days (
  day TEXT NOT NULL,
  class TEXT NOT NULL,
  rows_read INTEGER NOT NULL,
  rows_written INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (day, class)
  ) WITHOUT ROWID;

CREATE TABLE mind_sessions (
  session_id TEXT PRIMARY KEY,
  role TEXT NOT NULL,
  wake_id TEXT,
  claimed_at INTEGER NOT NULL,
  th_version TEXT,
  constitution_sha256 TEXT,
  laws_pinned INTEGER NOT NULL DEFAULT 0,
  tainted_at INTEGER,
  taint_source TEXT,
  ended_at INTEGER,
  day TEXT NOT NULL,
  last_owner_at INTEGER
  , taint_event_at INTEGER, songs_at INTEGER, off_record_at INTEGER) WITHOUT ROWID;

CREATE INDEX mind_sessions_claimed ON mind_sessions (claimed_at);

CREATE INDEX mind_sessions_open ON mind_sessions (role) WHERE ended_at IS NULL;

CREATE INDEX mind_sessions_songs ON mind_sessions (role, songs_at) WHERE songs_at IS NOT NULL;

CREATE INDEX mind_sessions_taint_event ON mind_sessions (role, coalesce(taint_event_at, tainted_at))
  WHERE tainted_at IS NOT NULL;

CREATE INDEX mind_sessions_tainted ON mind_sessions (role, tainted_at) WHERE tainted_at IS NOT NULL;

CREATE TABLE mixes (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  refs_json TEXT NOT NULL,
  tracks INTEGER NOT NULL,
  recipe TEXT,
  actor TEXT NOT NULL,
  created_at INTEGER NOT NULL
  ) WITHOUT ROWID;

CREATE INDEX mixes_created ON mixes (created_at);

CREATE TABLE muse_notes (
  seq INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  author TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
  , order_id TEXT);

CREATE INDEX muse_notes_order ON muse_notes (order_id, seq);

CREATE TABLE night_reports (
  day TEXT PRIMARY KEY,
  written_at INTEGER NOT NULL,
  session_id TEXT NOT NULL,
  headline TEXT NOT NULL,
  lines_json TEXT NOT NULL,
  counts_json TEXT NOT NULL,
  req_sha256 TEXT NOT NULL,
  ledger_id TEXT NOT NULL,
  message_id TEXT
  , note TEXT) WITHOUT ROWID;

CREATE TABLE night_runs (
  day TEXT PRIMARY KEY,
  started_at INTEGER NOT NULL,
  step INTEGER NOT NULL DEFAULT 0,
  steps_json TEXT NOT NULL DEFAULT '{}',
  done_at INTEGER,
  session_id TEXT
  ) WITHOUT ROWID;

CREATE TABLE op_batches (
  key TEXT PRIMARY KEY,
  route TEXT NOT NULL,
  req_sha256 TEXT NOT NULL,
  status INTEGER NOT NULL,
  result_json TEXT NOT NULL,
  at INTEGER NOT NULL
  ) WITHOUT ROWID;

CREATE TABLE open_threads (
  id TEXT PRIMARY KEY,
  text TEXT NOT NULL,
  owner TEXT NOT NULL,
  due_at INTEGER,
  tags_json TEXT,
  status TEXT NOT NULL,
  evidence_json TEXT NOT NULL,
  opened_at INTEGER NOT NULL,
  last_progress_at INTEGER,
  closed_at INTEGER,
  closed_why TEXT
  , provenance TEXT) WITHOUT ROWID;

CREATE INDEX open_threads_due ON open_threads (due_at) WHERE status = 'open';

CREATE TABLE perf_days (
  day TEXT NOT NULL,
  metric TEXT NOT NULL,
  p50 REAL, p75 REAL, p95 REAL,
  n INTEGER NOT NULL,
  PRIMARY KEY (day, metric)
  ) WITHOUT ROWID;

CREATE TABLE photo_looks (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  source TEXT NOT NULL,
  recipe_json TEXT NOT NULL,
  panels TEXT NOT NULL,
  tag TEXT,
  film TEXT,
  credit TEXT,
  thumb_key TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
  ) WITHOUT ROWID;

CREATE TABLE photo_versions (
  id TEXT PRIMARY KEY,
  photo_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  name TEXT,
  recipe_json TEXT NOT NULL,
  recipe_sha TEXT NOT NULL,
  created_at INTEGER NOT NULL
  ) WITHOUT ROWID;

CREATE INDEX photo_versions_photo ON photo_versions (photo_id, kind, created_at);

CREATE TABLE photos (
  id TEXT PRIMARY KEY,
  drive_id TEXT,
  name TEXT NOT NULL,
  format TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  sha256 TEXT,
  camera TEXT,
  film TEXT,
  width INTEGER,
  height INTEGER,
  taken_at INTEGER NOT NULL,
  day TEXT NOT NULL,
  rating INTEGER NOT NULL DEFAULT 0,
  flag TEXT,
  preview_key TEXT,
  preview_sha TEXT,
  deleted_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
  , recipe_json TEXT, recipe_sha TEXT, pair_id TEXT, favorite INTEGER NOT NULL DEFAULT 0, info TEXT) WITHOUT ROWID;

CREATE INDEX photos_deleted ON photos (deleted_at) WHERE deleted_at IS NOT NULL;

CREATE UNIQUE INDEX photos_drive ON photos (drive_id);

CREATE INDEX photos_favorite ON photos (day, taken_at) WHERE deleted_at IS NULL AND favorite = 1;

CREATE TABLE photos_gone (
  drive_id TEXT PRIMARY KEY,
  purged_at INTEGER NOT NULL
  ) WITHOUT ROWID;

CREATE INDEX photos_rated ON photos (rating, day, taken_at) WHERE deleted_at IS NULL AND rating > 0;

CREATE INDEX photos_shelf ON photos (day, taken_at) WHERE deleted_at IS NULL;

CREATE TABLE podcast_follows (
  feed_url TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  author TEXT NOT NULL,
  artwork TEXT NOT NULL,
  followed INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  synced_at INTEGER NOT NULL,
  checked_at INTEGER,
  latest_at INTEGER,
  new_n INTEGER NOT NULL DEFAULT 0,
  fails INTEGER NOT NULL DEFAULT 0,
  show_id TEXT NOT NULL DEFAULT ''
  ) WITHOUT ROWID;

CREATE INDEX podcast_follows_show ON podcast_follows (show_id);

CREATE INDEX podcast_follows_synced ON podcast_follows (synced_at);

CREATE TABLE podcast_prefs (
  name TEXT PRIMARY KEY,
  value REAL NOT NULL,
  updated_at INTEGER NOT NULL,
  synced_at INTEGER NOT NULL
  ) WITHOUT ROWID;

CREATE TABLE podcast_progress (
  key TEXT PRIMARY KEY,
  position_s REAL NOT NULL,
  duration_s REAL NOT NULL,
  played INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  synced_at INTEGER NOT NULL
  ) WITHOUT ROWID;

CREATE INDEX podcast_progress_synced ON podcast_progress (synced_at);

CREATE TABLE podcast_queue (
  key TEXT PRIMARY KEY,
  pos INTEGER NOT NULL,
  queued INTEGER NOT NULL,
  episode TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  synced_at INTEGER NOT NULL
  ) WITHOUT ROWID;

CREATE INDEX podcast_queue_synced ON podcast_queue (synced_at);

CREATE TABLE predictions (
  id TEXT PRIMARY KEY,
  made_at INTEGER NOT NULL,
  made_by TEXT NOT NULL,
  category TEXT NOT NULL,
  args_json TEXT NOT NULL,
  day TEXT NOT NULL,
  p REAL NOT NULL,
  why TEXT NOT NULL,
  outcome INTEGER,
  base REAL,
  resolved_at INTEGER,
  req_sha256 TEXT NOT NULL
  ) WITHOUT ROWID;

CREATE INDEX predictions_category ON predictions (category, resolved_at);

CREATE INDEX predictions_made ON predictions (made_at);

CREATE INDEX predictions_open ON predictions (day) WHERE resolved_at IS NULL;

CREATE TABLE proposals (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  created_by TEXT NOT NULL,
  session_id TEXT,
  class TEXT NOT NULL,
  question TEXT NOT NULL,
  why TEXT NOT NULL,
  if_ignored TEXT NOT NULL,
  odds REAL,
  options_json TEXT NOT NULL,
  safe TEXT NOT NULL DEFAULT 'reject',
  target TEXT,
  spec_json TEXT NOT NULL,
  spec_hash TEXT NOT NULL,
  op TEXT NOT NULL,
  ref TEXT,
  status TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  visible_from INTEGER NOT NULL,
  show_from INTEGER NOT NULL,
  snoozes INTEGER NOT NULL DEFAULT 0,
  decided_at INTEGER,
  decided_by_device TEXT,
  decided_via TEXT,
  decided_message_id TEXT,
  executed_ledger_id TEXT,
  result_json TEXT,
  req_sha256 TEXT
  ) WITHOUT ROWID;

CREATE INDEX proposals_decided ON proposals (decided_at) WHERE decided_at IS NOT NULL;

CREATE INDEX proposals_message ON proposals (decided_message_id) WHERE decided_message_id IS NOT NULL;

CREATE INDEX proposals_open ON proposals (created_at) WHERE status IN ('waiting', 'approved');

CREATE INDEX proposals_ref ON proposals (ref) WHERE ref IS NOT NULL;

CREATE TABLE reminders (
  id TEXT PRIMARY KEY,
  text TEXT NOT NULL,
  at INTEGER NOT NULL,
  fire_at INTEGER NOT NULL,
  state TEXT NOT NULL,
  origin TEXT NOT NULL,
  source_message_id TEXT,
  created_at INTEGER NOT NULL,
  fired_at INTEGER,
  cancelled_at INTEGER,
  message_id TEXT,
  push_until INTEGER,
  req_sha256 TEXT NOT NULL
  ) WITHOUT ROWID;

CREATE INDEX reminders_closed ON reminders (coalesce(fired_at, cancelled_at)) WHERE state != 'set';

CREATE INDEX reminders_due ON reminders (fire_at) WHERE state = 'set';

CREATE INDEX reminders_source ON reminders (source_message_id) WHERE source_message_id IS NOT NULL;

CREATE TABLE reports (
  kind TEXT NOT NULL,
  at INTEGER NOT NULL,
  id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  body_json TEXT NOT NULL,
  PRIMARY KEY (kind, at, id)
  ) WITHOUT ROWID;

CREATE TABLE routines (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  what TEXT NOT NULL,
  why TEXT NOT NULL,
  steps_json TEXT NOT NULL,
  cond_json TEXT NOT NULL,
  when_text TEXT NOT NULL,
  event_type TEXT,
  actor TEXT NOT NULL,
  proposal_id TEXT NOT NULL,
  permit TEXT,
  status TEXT NOT NULL,
  approved_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  next_at INTEGER,
  last_run_at INTEGER,
  last_ledger_id TEXT,
  last_day TEXT,
  last_error TEXT
  ) WITHOUT ROWID;

CREATE INDEX routines_event ON routines (event_type) WHERE event_type IS NOT NULL AND status = 'on';

CREATE INDEX routines_next ON routines (next_at) WHERE next_at IS NOT NULL;

CREATE TABLE session_notes (
  id TEXT PRIMARY KEY,
  session_id TEXT,
  wake_id TEXT,
  role TEXT NOT NULL,
  thread_id TEXT,
  created_at INTEGER NOT NULL,
  body TEXT NOT NULL,
  open_items_json TEXT NOT NULL
  , tainted INTEGER NOT NULL DEFAULT 0) WITHOUT ROWID;

CREATE INDEX session_notes_at ON session_notes (created_at);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  actor TEXT NOT NULL
  ) WITHOUT ROWID;

CREATE TABLE surfaces (
  app TEXT NOT NULL,
  slot TEXT NOT NULL,
  kind TEXT NOT NULL,
  schema INTEGER NOT NULL,
  payload_json TEXT NOT NULL,
  why TEXT NOT NULL,
  topic_key TEXT NOT NULL,
  ref TEXT,
  expires_at INTEGER,
  written_at INTEGER NOT NULL,
  actor TEXT NOT NULL,
  ledger_id TEXT,
  seq INTEGER NOT NULL, facts_json TEXT,
  PRIMARY KEY (app, slot)
  ) WITHOUT ROWID;

CREATE TABLE threads (
  id TEXT PRIMARY KEY,
  day TEXT NOT NULL,
  kind TEXT NOT NULL,
  title TEXT,
  title_source TEXT,
  summary TEXT,
  status TEXT NOT NULL,
  continues TEXT,
  started_at INTEGER NOT NULL,
  filed_at INTEGER,
  message_count INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
  , purge_at INTEGER, deleted_at INTEGER, kind_was TEXT, topic TEXT) WITHOUT ROWID;

CREATE UNIQUE INDEX threads_daily_day ON threads (day) WHERE kind = 'daily';

CREATE INDEX threads_day ON threads (day);

CREATE INDEX threads_deleted ON threads (deleted_at) WHERE deleted_at IS NOT NULL;

CREATE INDEX threads_purge ON threads (purge_at) WHERE purge_at IS NOT NULL;

CREATE INDEX threads_status_updated ON threads (status, updated_at);

CREATE TABLE topics (
  topic_key TEXT PRIMARY KEY,
  last_shown_at INTEGER,
  ignored_at INTEGER,
  shown_count INTEGER NOT NULL DEFAULT 0
  , quiet_from INTEGER, quiet_until INTEGER, said_at INTEGER, reopened_at INTEGER, lands_json TEXT) WITHOUT ROWID;

CREATE TABLE verbs (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  actor TEXT NOT NULL,
  verb TEXT NOT NULL,
  schema INTEGER NOT NULL,
  ref TEXT,
  args_json TEXT NOT NULL,
  device_id TEXT,
  status TEXT NOT NULL,
  proposal_id TEXT,
  ledger_id TEXT,
  expires_at INTEGER NOT NULL,
  claimed_at INTEGER,
  claimed_by TEXT,
  claims INTEGER NOT NULL DEFAULT 0,
  done_at INTEGER,
  result_json TEXT,
  undo_json TEXT,
  error_json TEXT,
  req_sha256 TEXT
  , fire_at INTEGER, plan_id TEXT, why TEXT, permit TEXT) WITHOUT ROWID;

CREATE INDEX verbs_open ON verbs (created_at) WHERE status IN ('pending', 'claimed');

CREATE INDEX verbs_scheduled ON verbs (fire_at) WHERE status = 'scheduled';

CREATE TABLE voice_versions (
  seq INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  at INTEGER NOT NULL,
  by TEXT NOT NULL,
  text TEXT NOT NULL,
  why TEXT,
  session_id TEXT,
  ledger_id TEXT
  );

CREATE TABLE wakes (
  id TEXT PRIMARY KEY,
  at INTEGER NOT NULL,
  task TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL,
  fired_at INTEGER,
  fire_status INTEGER,
  fire_error TEXT,
  session_id TEXT,
  claimed_at INTEGER,
  claim_match TEXT,
  retry_of TEXT,
  first_reply_at INTEGER,
  ended_at INTEGER,
  end_reason TEXT
  , reason_json TEXT, outside_ms INTEGER) WITHOUT ROWID;

CREATE INDEX wakes_at ON wakes (at);

CREATE INDEX wakes_open ON wakes (at) WHERE status IN ('fired', 'unclaimed');

CREATE TABLE watchdogs (
  name TEXT PRIMARY KEY,
  state TEXT NOT NULL,
  since INTEGER,
  detail TEXT,
  trips INTEGER NOT NULL DEFAULT 0,
  checked_at INTEGER NOT NULL,
  snapshot_json TEXT,
  handled_at INTEGER,
  handled_outcome TEXT,
  handled_note TEXT
  ) WITHOUT ROWID;

CREATE INDEX watchdogs_tripped ON watchdogs (state) WHERE state = 'tripped';

CREATE TABLE watches (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  fire_at INTEGER,
  type TEXT,
  ref TEXT,
  why TEXT NOT NULL,
  note TEXT,
  outside INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  until INTEGER NOT NULL,
  session_id TEXT,
  met_at INTEGER,
  met_ref TEXT,
  settled_at INTEGER,
  by TEXT,
  wake_id TEXT,
  to_session TEXT
  ) WITHOUT ROWID;

CREATE INDEX watches_settled ON watches (settled_at) WHERE settled_at IS NOT NULL;

CREATE INDEX watches_waiting ON watches (kind, type, fire_at) WHERE state IN ('live', 'queued');

CREATE TABLE work_orders (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  assignee TEXT NOT NULL,
  title TEXT NOT NULL,
  spec_json TEXT NOT NULL,
  personal INTEGER NOT NULL DEFAULT 0,
  approval_id TEXT,
  recurrence TEXT,
  day TEXT,
  deadline_at INTEGER NOT NULL,
  status TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  claimed_at INTEGER,
  heartbeat_at INTEGER,
  heartbeat_note TEXT,
  result_json TEXT,
  result_valid INTEGER,
  result_errors_json TEXT,
  finished_at INTEGER
  , message_id TEXT, said TEXT, invalid INTEGER NOT NULL DEFAULT 0, not_before INTEGER, slow_at INTEGER, files_json TEXT, time_limit_ms INTEGER) WITHOUT ROWID;

CREATE INDEX work_orders_kind_day ON work_orders (kind, day);

CREATE INDEX work_orders_new ON work_orders (created_at);

CREATE INDEX work_orders_open ON work_orders (status, created_at);
