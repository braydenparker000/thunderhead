// Muse's files for an order it holds (PUT /v1/work/orders/:id/files/:file, MUSE-PROTOCOL.md §3a):
// pictures, PDFs, CSV and plain text for the owner, kept as chat files are (the bytes in the private
// bucket under chat/files/, then a `files` row, uploader `muse`) and listed on the order. Its done
// line carries them (lines.ts), and the mind reads one with `th file <ref>` like any chat file. At
// most WORK_LIMITS.files to an order. Muse's files never go on another order or on anyone else's
// message, and the same id with the same bytes again is the same file.
import type { Attachment } from '../../../../shared/contract/api';
import { MUSE_FILE_TYPES, WORK_LIMITS } from '../../../../shared/contract/work.ts';
import { Fail, invalid } from '../../lib/result';
import type { Db } from '../../objects/base';
import type { Writer } from '../../objects/commit';
import * as files from '../files/ops';
import * as fstore from '../files/store';
import { held } from './ops';
import * as store from './store';

const taken = () => new Fail('conflict', [{ path: 'file', issue: 'that id is another file' }]);

/** Before the bytes go up (reads only): the order is Muse's to add to (claimed, or late), the type is
 * one Muse may send, and there is room. The same file again answers it (`had`); an id already used
 * by another file is 409. */
export function check(db: Db, orderId: string, fileId: string, sha: string, type: string): Attachment | null {
  if (!(MUSE_FILE_TYPES as readonly string[]).includes(type))
    throw invalid('Content-Type', `one of ${MUSE_FILE_TYPES.join(', ')}`);
  const o = held(db, orderId);
  const had = fstore.byId(db, fileId);
  const mine = store.filesOf(o);
  if (had) {
    if (had.sha256 !== sha || had.uploaded_by !== 'muse' || !mine.some((f) => f.ref === `file:${fileId}`))
      throw taken();
    return fstore.toAttachment(had);
  }
  if (mine.length >= WORK_LIMITS.files) throw invalid('file', `at most ${WORK_LIMITS.files} files to an order`);
  return null;
}

/** Records a file whose bytes are already in the bucket and lists it on the order. */
export function add(w: Writer, orderId: string, f: files.NewFile): { file: Attachment; created: boolean } {
  const had = check(w.db, orderId, f.id, f.sha256, f.type);
  if (had) return { file: had, created: false };
  const out = files.put(w, 'muse', f);
  const o = store.order(w.db, orderId) as store.OrderRow;
  store.setStatus(w.db, orderId, { status: o.status, files_json: JSON.stringify([...store.filesOf(o), out.file]) });
  w.change('work', `work:${orderId}`);
  return out;
}
