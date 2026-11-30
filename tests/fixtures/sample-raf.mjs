// The real RAF the RAW tests open: raw.pixls.us's public CC0 Fujifilm X-E5 sample, fetched at test time into the temp
// folder (never committed) and checked by its SHA-256. Each test that needs it calls `sampleRaf()` itself, so none
// depends on another test having fetched it first: offline, or with the host unreachable, it says why and the test skips.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const SAMPLE = {
  url: 'https://raw.pixls.us/getfile.php/8509/nice/Fujifilm%20-%20X-E5%20-%2014bit%20lossy%20compressed%20%283:2%29.RAF',
  sha256: '28f56cc9784164209e92fae209bdcc78267bd692aa2fb964595485f7e93692ab',
};
/** Where the sample is kept between runs. */
export const RAF = join(tmpdir(), 'th-photos-engine-sample', 'xe5-8509.raf');

let known = /** @type {{ file: string } | { why: string } | null} */ (null);
const ok = () => existsSync(RAF) && createHash('sha256').update(readFileSync(RAF)).digest('hex') === SAMPLE.sha256;

/** The sample's path, fetched first if it is not here yet, or why it cannot be had. Checked once a process.
 * @returns {{ file: string, why?: undefined } | { why: string, file?: undefined }} */
export function sampleRaf() {
  if (known) return /** @type {any} */ (known);
  if (ok()) return (known = { file: RAF });
  if (process.env.TH_OFFLINE) return (known = { why: 'the sample RAF is not here, and TH_OFFLINE is set' });
  mkdirSync(join(RAF, '..'), { recursive: true });
  try {
    execFileSync('curl', ['-sSfL', '--max-time', '180', '-o', RAF, SAMPLE.url], { stdio: ['ignore', 'ignore', 'pipe'] });
  } catch (e) {
    rmSync(RAF, { force: true });
    return (known = { why: `the sample RAF is not here: offline or its host is unreachable (${String(/** @type {Error} */ (e).message).split('\n')[0]})` });
  }
  return (known = ok() ? { file: RAF } : { why: 'the downloaded sample RAF does not match its SHA-256' });
}
