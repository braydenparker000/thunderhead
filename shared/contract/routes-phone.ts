// The owner's phone's own routes, kept beside routes.ts, which spreads them into ROUTES: no import
// here, so the registry stays importable on its own (routes.ts is at its length). The workshop's
// files (workshop.ts, API.md §11.27), Astra's copy and relay (astra.ts, API.md §11.21), Guitar's
// progress (guitar.ts, API.md §11.28), Music's marks and playlists (music-sync.ts, API.md §11.29), and
// the look Worlds Without Number's pictures (API.md §11.31).
// (Until 2026-11-30 this file was routes-photos.ts and also held the old Photos app's routes.)
export const PHONE_ROUTES = {
  // The workshop's files: writes/deletes owner's phone only; reads also `ci` for diagnostics (reports, samples).
  'GET /v1/workshop': { who: ['D', 'I'], phase: 'P9', note: 'the files sent for the workshop, newest first, and how much room they take' },
  'GET /v1/workshop/:id/parts/:n': { who: ['D', 'I'], phase: 'P9', note: "one piece's raw bytes (private, no-store, nosniff, attachment)" },
  'PUT /v1/workshop/:id/parts/:n': { who: ['D'], phase: 'P9', note: '?bytes=<the whole file>; one piece, bytes: 8 MiB but the last; TH-File-Name, TH-Sha256 of the piece' },
  'DELETE /v1/workshop/:id': { who: ['D'], phase: 'P9', note: 'removes a file, every piece' },
  // The Photos self-test's reports (selftest.ts): writes/deletes owner's phone only; reads also `ci` for diagnostics; never logged.
  'PUT /v1/selftest/:id/:name': { who: ['D'], phase: 'P9', note: 'name report.json (≤ 256 KiB) or crop-01.png … crop-12.png (≤ 1.5 MiB, a PNG); kept 14 days; a 21st report a day: 429' },
  'GET /v1/selftest': { who: ['D', 'I'], phase: 'P9', note: 'the reports kept, newest first, each with its files' },
  'GET /v1/selftest/:id/:name': { who: ['D', 'I'], phase: 'P9', note: "one file's bytes (private, no-store, nosniff, attachment)" },
  'DELETE /v1/selftest/:id': { who: ['D'], phase: 'P9', note: "removes one report: its report.json and crops, nothing else: 204" },
  // Astra's copy of the owner's data (astra.ts, ASTRA.md §5.3): the owner's phone only (agent keys 403); sealed, never read or logged.
  'GET /v1/astra/backup': { who: ['D'], phase: 'P8', note: '?known=<version>: {version, saved_at, copy}: the copy kept for every phone, opened; all null when none; copy null when it does not open; {version, saved_at, same: true} when known is the version kept' },
  'PUT /v1/astra/backup': { who: ['D'], phase: 'P8', note: '?base=<version>; the body is the copy (≤ 1 MiB as sent, tagged sync/1, known keys only), sealed as sent in place of the copy base names; another kept now is 409 conflict' },
  'DELETE /v1/astra/backup': { who: ['D'], phase: 'P8', note: 'removes the copy and its daily copies: 204' },
  // Astra's relay: the owner's phone only (agent keys 403); addresses in transit, never kept or logged.
  'POST /v1/astra/play': { who: ['D'], phase: 'P8', note: "{link, hash?, fileIndex?, fileName?, fileSize?, mode play|ahead}: a film's direct address from TorBox with the Worker's key, else url null (the page plays the add-on's link); not cached for certain: 503; ahead never adds; add-on links are not opened unless ASTRA_FOLLOW is on" },
  'GET /v1/astra/torbox': { who: ['D'], phase: 'P8', note: 'whether the TorBox key is set and accepted, and the plan number' },
  'GET /v1/astra/torbox/servers': { who: ['D'], phase: 'P8', note: "TorBox's public speed-test files: each server group's label, region and test file (none carrying a token), for the lab; 6 a minute" },
  // Guitar's progress, one record per song (guitar.ts): the owner's phone only; the newer updated_at wins.
  'PUT /v1/guitar/progress': { who: ['D'], phase: 'P6', note: '1–50 songs, each ≤ 16,000 characters; the newer updated_at wins' },
  'GET /v1/guitar/progress': { who: ['D'], phase: 'P6', note: '?since=&cursor=: what changed since, oldest first, ≤ 100 a page' },
  // Music's own data, one record per song and per playlist (music-sync.ts): the owner's phone only.
  'PUT /v1/music/marks': { who: ['D'], phase: 'P5', note: "1–200 songs' rating (the newer rated_at wins, kept in track_ratings) and plays (the larger kept)" },
  'GET /v1/music/marks': { who: ['D'], phase: 'P5', note: '?since=&cursor=: songs whose marks changed since, oldest first, ≤ 200 a page' },
  'PUT /v1/music/playlists': { who: ['D'], phase: 'P5', note: '1–20 playlists, each ≤ 450,000 characters; the newer updated_at wins; deleted ones kept 30 days' },
  'GET /v1/music/playlists': { who: ['D'], phase: 'P5', note: '?since=&cursor=: playlists changed since (deleted ones too), oldest first, ≤ 200 a page' },
  // The look Worlds Without Number's pictures (areas/look/routes.ts), under the folder of the look it replaced, Evening
  // Chapel: read-only, the owner's phone only, which keeps them.
  'GET /v1/look/chapel/:release/:file': { who: ['D'], phase: 'P9', note: "a release's scene.json or live.json, from the private bucket" },
  'GET /v1/look/chapel/:release/:dir/:file': { who: ['D'], phase: 'P9', note: 'one of its room/, still/, video/ or sprites/ files, bytes; byte ranges' },
  // The weights of the owner's own networks for Photos (areas/photos/nets.ts): private, read-only, the owner's phone only.
  'GET /v1/photos/nets/:release/:file': { who: ['D'], phase: 'P9', note: "a network's weights, bytes, from the private bucket; byte ranges" },
} as const;
