// The tile size the full-size view keeps its colours in (frontend/lab/engine/tile-cache.js `T`), read from the source so
// the seam measure follows it when it changes; 96 where the file is not there (an older build).
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const file = fileURLToPath(new URL('../../frontend/lab/engine/tile-cache.js', import.meta.url));
const m = existsSync(file) ? readFileSync(file, 'utf8').match(/export const T = (\d+)/) : null;
/** The kept tiles' side, in sensor pixels. */
export const T = m ? Number(m[1]) : 96;
