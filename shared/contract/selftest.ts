// The Photos self-test's reports (docs/engineering/TRUTH.md, frontend/lab/selftest/): what the owner's phone measured of
// its own editor engine (the GPU it has, the timings, the build, the measures) and the crops it measured them on, sent
// from the phone so the agent that builds the editor can see what the real phone's graphics chip made. One report is a
// JSON file and up to `crops` PNGs, each its own object under `selftest/<day>/<id>/` in the private bucket (the day the
// report's UUIDv7 id was made, UTC); no table, no rows. The crops are of the owner's photos: personal content, behind
// sign-in only, never logged. Kept `keep_days` days, then the daily prune removes them; the owner may delete one
// report at once (DELETE). At most `reports_per_day` reports a day.
import type { Id, Ms } from './api';

export const SELFTEST_LIMITS = {
  /** A crop (PNG). */
  crop_bytes: 1_572_864,
  /** The report (JSON). */
  report_bytes: 256 * 1024,
  /** Crops a report. */
  crops: 12,
  /** Days a report is kept. */
  keep_days: 14,
  /** Reports a day (a new id past this is refused, 429). */
  reports_per_day: 20,
} as const;

/** A file's name in a report: the report, or a crop by number. */
export const SELFTEST_NAME = /^(report\.json|crop-(0[1-9]|1[0-2])\.png)$/;

export interface SelftestFile {
  name: string;
  bytes: number;
}

export interface SelftestItem {
  id: Id;
  /** The UTC day it belongs to (YYYY-MM-DD). */
  day: string;
  files: SelftestFile[];
  /** When its first file arrived. */
  at: Ms;
}

export interface SelftestListResponse {
  items: SelftestItem[];
}

export interface SelftestPutResponse {
  id: Id;
  name: string;
  files: number;
}
