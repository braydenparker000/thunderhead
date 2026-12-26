// @ts-check
// Supercell's weights on the phone. Home fetches them (apps/home/boot.js), once, signed in, from the owner's private
// storage: Photos' own page may reach no server at all, and stays so. They are checked against the fingerprint the app was
// built with (net-super-pin.js) and kept in Cache Storage, where Photos reads them and signing out wipes them with
// everything else (th/session.js). Never waited for: a photo opened before they are here is made by Anvil.
import { SUPERCELL } from './net-super-pin.js';

const CACHE = 'th-nets';
/** @typedef {{ release: string, sha256: string, enhance?: boolean }} Pin */
/** What a release's file, and all it makes, is known by: its name and the start of its fingerprint; '' with none named. @param {Pin} [pin] */
export const superId = (pin = SUPERCELL) => (pin.release ? `${pin.release}.${pin.sha256.slice(0, 8)}` : '');
/** The name its file is kept under: never fetched, only a name. @param {Pin} pin */
const keyOf = (pin) => new URL(`/nets-kept/${superId(pin)}.bin`, location.href).href;
/** Whether the bytes are the file the app was built for. @param {ArrayBuffer} bytes @param {Pin} pin */
const whole = async (bytes, pin) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) => b.toString(16).padStart(2, '0')).join('') === pin.sha256;

/** The kept file, or null: none named, none here yet, or not whole (it goes, to be fetched again). @param {Pin} [pin] @returns {Promise<ArrayBuffer | null>} */
export async function keptSuper(pin = SUPERCELL) {
  if (!pin.release || typeof caches === 'undefined') return null;
  try {
    const store = await caches.open(CACHE), bytes = await (await store.match(keyOf(pin)))?.arrayBuffer();
    if (!bytes) return null;
    if (await whole(bytes, pin)) return bytes;
    await store.delete(keyOf(pin));
  } catch { /* a private window, or storage that will not open: Anvil */ }
  return null;
}
/** Whether the phone has it, without reading it. @param {Pin} [pin] */
export async function hasSuper(pin = SUPERCELL) {
  if (!pin.release || typeof caches === 'undefined') return false;
  try { return Boolean(await (await caches.open(CACHE)).match(keyOf(pin))); } catch { return false; }
}

/** What Supercell's work is kept under while it is the network that runs on this phone; '' while another does, or none is named. */
export async function superNow() {
  if (!superId()) return '';
  return /^Supercell/.test(await (await import('./neural.js')).probeModelName().catch(() => '')) ? superId() : '';
}

/** Whether Photos offers Enhance: the release named has that end, Supercell is the network that runs on this phone, and the end
 * itself, once it has compiled here, gave a right picture (net-super-bridge.js). @param {Pin} [pin] */
export const enhances = async (pin = SUPERCELL) => Boolean(pin.enhance && (await superNow()) && (await import('./neural.js')).compiledSecond() !== false);

let coming = /** @type {Promise<boolean> | null} */ (null);
/** Home: fetches the file unless the phone has it, and keeps it: true when it is there. An older release's goes once this
 * one is whole. Signed out, offline, saving data or not there: false, and the next time home opens tries again; nobody is
 * sent to sign in for it. @param {Pin} [pin] */
export function fetchSuper(pin = SUPERCELL) {
  if (!pin.release || typeof caches === 'undefined' || /** @type {any} */ (navigator).connection?.saveData) return Promise.resolve(false);
  coming ||= (async () => {
    if (await hasSuper(pin)) return true;
    const [{ api, configured }, { store: session }] = await Promise.all([import('/th/client.js'), import('/th/session.js')]), me = configured ? await session.read() : null;
    if (!me) return false;
    const bytes = await (await api.download(`/v1/photos/nets/${pin.release}/supercell.bin`, me.token)).arrayBuffer();
    if (!(await whole(bytes, pin))) throw new Error('its file is not the one this app was built for');
    const store = await caches.open(CACHE), key = keyOf(pin);
    await store.put(key, new Response(bytes, { headers: { 'Content-Type': 'application/octet-stream' } }));
    // (signed out while it came, here or in another tab: what the wipe took away is not put back)
    if ((await session.read())?.token !== me.token) { await caches.delete(CACHE); return false; }
    for (const old of await store.keys()) if (old.url !== key) await store.delete(old);
    localStorage.removeItem('th.editor.net.ran');   // (neural.js: which network ran here last; the next page finds out anew)
    return true;
  })().catch((err) => { console.warn('Supercell was not fetched; Anvil stays:', err); return false; });
  return coming;
}
