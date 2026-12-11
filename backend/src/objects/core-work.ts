// Work orders and the Briefing's half of the Core object (areas/work, MUSE-PROTOCOL.md): the
// mind's orders (the owner's `@muse` are made with their message, core.ts), Muse's calls and
// uploads, the tick's leases, deadlines and upload batches, and what the Briefing page shows. A
// code layer of the one Core class. (The Daily Board, its brief and approval were cut on 2026-10-31.)

import type { Attachment } from '../../../shared/contract/api';
import type { BriefingResponse, CalendarEvent, CalendarResponse } from '../../../shared/contract/briefing.ts';
import type { Permit } from '../../../shared/contract/permits.ts';
import type {
  MuseNote,
  WorkClaim,
  WorkHello,
  WorkOrder,
  WorkOrderPut,
  WorkStatus,
} from '../../../shared/contract/work.ts';
import { briefing } from '../areas/briefing/assemble';
import * as calendar from '../areas/briefing/calendar-store';
import { type Forecast, type Place, weatherTile } from '../areas/briefing/weather';
import { logicalDay } from '../areas/conversation/day';
import type { NewFile } from '../areas/files/ops';
import { byId as fileById } from '../areas/files/store';
import { deleteSetting, getSetting, putSetting } from '../areas/settings/store';
import { uploaded } from '../areas/work/batch';
import * as museFiles from '../areas/work/files';
import * as work from '../areas/work/ops';
import { create } from '../areas/work/placed';
import * as wstore from '../areas/work/store';
import { attempt, Fail, invalid, type Out } from '../lib/result';
import type { Caller } from './caller';
import { CoreBackups } from './core-backups';

export abstract class CoreWork extends CoreBackups {
  /** The tick's work pass. */
  protected workTick(now: number): void {
    if (this.sandboxed) return;
    this.write((w) => work.tick(w), now);
  }

  workCreate(c: Caller, id: string, r: WorkOrderPut): Out<{ order: WorkOrder; created: boolean; permit?: Permit }> {
    return this.run((w) => create(w, c, id, r));
  }
  workCancel(_c: Caller, id: string): Out<{ status: 'cancelled' }> {
    return this.run((w) => work.cancel(w, id));
  }
  /** Newest first, each queued one with its place (from the open orders: ≤ 100 rows read more). */
  workList(limit: number, status?: WorkStatus): WorkOrder[] {
    const rows = wstore.list(this.db, limit, status);
    const places = rows.some((r) => r.status === 'queued')
      ? wstore.queuePlaces(wstore.open(this.db), Date.now())
      : null;
    return rows.map((r) => wstore.toOrder(r, places?.get(r.id) ?? null));
  }
  workOrder(id: string): WorkOrder | null {
    const o = wstore.order(this.db, id);
    if (!o) return null;
    const place = o.status === 'queued' ? (wstore.queuePlaces(wstore.open(this.db), Date.now()).get(id) ?? null) : null;
    return wstore.toOrder(o, place);
  }

  workHello(): WorkHello {
    return this.write((w) => work.hello(w));
  }
  workClaim(): WorkClaim | null {
    // Read first: a claim with nothing to take opens no write (MUSE-PROTOCOL.md §2).
    const now = Date.now();
    if (work.nothingToClaim(this.db, now)) return null;
    return this.write((w) => work.claim(w), now);
  }
  workHeartbeat(id: string, note: string | null): Out<{ lease_until: number }> {
    return this.run((w) => work.heartbeat(w, id, note));
  }
  workResult(
    id: string,
    result: unknown,
    files?: string[],
  ): Out<{ ok: true } | { ok: false; problems: string[]; left: number }> {
    return this.run((w) => work.result(w, id, result, files));
  }
  /** Before Muse's file goes up (reads only): its order and id are good; the same file again is that file. */
  workFileCheck(orderId: string, fileId: string, sha: string, type: string): Out<Attachment | null> {
    return attempt(() => museFiles.check(this.db, orderId, fileId, sha, type));
  }
  /** Whether a file row has this id (reads only): an upload whose row failed keeps its bytes then. */
  workFileKnown(fileId: string): boolean {
    return fileById(this.db, fileId) !== null;
  }
  /** Muse's file, its bytes already in the bucket: its row, and the order lists it. */
  workFile(orderId: string, f: NewFile): Out<{ file: Attachment; created: boolean }> {
    return this.run((w) => museFiles.add(w, orderId, f));
  }
  workFail(id: string, reason: string, retry: boolean): Out<{ status: string }> {
    return this.run((w) => work.fail(w, id, reason, retry));
  }
  /** Songs Muse registered through its signed route (areas/music/upload.ts): its upload batch. */
  workUploaded(ids: string[], artists: string[]): void {
    if (this.sandboxed) return;
    this.write((w) => uploaded(w, ids, artists));
  }
  /** Muse's thread, or one order's progress lines. */
  museNotes(after: number, limit: number, orderId: string | null = null): MuseNote[] {
    return orderId ? wstore.notesOf(this.db, orderId, after, limit) : wstore.notesAfter(this.db, after, limit);
  }
  /** A note in Muse's thread; Muse's naming the order it holds is a progress line of it (a heartbeat). */
  museNote(id: string, author: MuseNote['author'], body: string, orderId: string | null = null): Out<{ id: string }> {
    return this.run((w) => {
      if (orderId && author !== 'muse') throw invalid('order_id', "only Muse's progress lines name an order");
      if (author === 'muse') work.touch(w);
      const had = wstore.note(w.db, id);
      if (had && (had.body !== body || had.author !== author || had.order_id !== orderId)) throw new Fail('conflict');
      if (orderId) work.heartbeat(w, orderId, body);
      wstore.insertNote(w.db, { id, author, body, order_id: orderId, at: w.at });
      w.change('work', `note:${id}`);
      return { id };
    });
  }

  /** GET /v1/briefing: what the Briefing page shows now; `songsAdded` and the songs still waiting
   * for a waveform (`waves`) from the Music object. */
  briefingNow(songsAdded: number | null = null, waves: number | null = null): BriefingResponse {
    const now = Date.now();
    const tz = this.tz();
    const day = logicalDay(now, tz);
    const { place, forecast } = this.weather();
    return briefing(this.db, {
      now,
      tz,
      day,
      weather: weatherTile(place, forecast, now, tz, getSetting(this.db, 'briefing.units')),
      songsAdded,
      waves,
      nightConfigured: this.nightConfigured(),
    });
  }

  /** The owner's country (ISO 3166-1 alpha-2) for the Holidays tile, or undefined. */
  ownerCountry(): string | undefined {
    const v = getSetting(this.db, 'owner.country');
    return typeof v === 'string' ? v : undefined;
  }

  /** PUT /v1/briefing/place: the place and, from the same lookup, the owner's country (a place
   * whose country the geocoder doesn't give leaves none, so the Holidays tile hides). */
  setPlace(place: Place, country: string | null, actor: string): void {
    this.write((w) => {
      putSetting(w.db, 'weather.place', place, actor, w.at);
      w.change('setting', 'setting:weather.place');
      if (country) putSetting(w.db, 'owner.country', country, actor, w.at);
      else deleteSetting(w.db, 'owner.country');
      w.change('setting', 'setting:owner.country');
    });
  }

  /** The country of a place kept before 2026-11-02 (when it wasn't asked), looked up once: kept
   * only while that place is still the one set and no country is. */
  backfillCountry(place: Place, country: string): void {
    this.write((w) => {
      const now = this.weather().place;
      if (!now || now.lat !== place.lat || now.lon !== place.lon || this.ownerCountry()) return;
      putSetting(w.db, 'owner.country', country, 'worker', w.at);
      w.change('setting', 'setting:owner.country');
    });
  }

  /** The weather's place and the forecast kept for it (BRIEFING.md §2): Core settings only. */
  weather(): { place: Place | null; forecast: Forecast | null } {
    return {
      place: (getSetting(this.db, 'weather.place') as Place | undefined) ?? null,
      forecast: (getSetting(this.db, 'weather.forecast') as Forecast | undefined) ?? null,
    };
  }

  /** A new forecast for the place it was asked for (a place changed meanwhile keeps its own). */
  putForecast(place: Place, f: Forecast): void {
    this.ctx.storage.transactionSync(() => {
      const now = this.weather().place;
      if (now && now.lat === place.lat && now.lon === place.lon)
        putSetting(this.db, 'weather.forecast', f, 'worker', f.at);
    });
  }

  // --- the owner's calendars (BRIEFING.md "Today"): the Worker fetches, Core keeps --------------

  /** Each calendar link with whether it is due a fetch (`all`: every one, the day roll), and the zone. */
  calendarPlan(all = false): { tz: string; links: ReturnType<typeof calendar.plan> } {
    return { tz: this.tz(), links: calendar.plan(this.db, Date.now(), all) };
  }

  /** A link's events from a good fetch (ignored if the link was removed meanwhile). */
  calendarPut(feed: string, url: string, rows: CalendarEvent[], at: number): void {
    this.ctx.storage.transactionSync(() => calendar.put(this.db, feed, url, rows, at));
  }

  /** A link's failed fetch: its code; its events stay for 48 hours. */
  calendarFailed(feed: string, url: string, code: string, at: number): void {
    this.ctx.storage.transactionSync(() => calendar.failed(this.db, feed, url, code, at));
  }

  /** GET /v1/briefing/calendar. */
  calendarList(days: number): CalendarResponse {
    return calendar.list(this.db, Date.now(), this.tz(), days);
  }
}
