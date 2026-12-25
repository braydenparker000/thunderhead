// @ts-check
// Which Supercell the app runs, or none. Its trained weights are private: they are never in this repository, only this
// name and fingerprint of the file that holds them, which lies in the owner's private bucket under nets/<release>/ and is
// read by the signed-in phone alone (net-super-store.js; API.md §11.32). With no release named nothing is fetched and
// Anvil is the network, as before.
// When one is named, apps/home/boot.js `NEXT_NET` is true as well (a test holds the two together): until then home asks
// for nothing of this at all.

/** @type {{ release: string, sha256: string, enhance?: boolean }} `sha256`: of the whole file, in hex; `enhance`: the file holds the second
 * end too, the one that draws likely fine texture, and Photos shows its slider (ui/tools/detail.js) */
export const SUPERCELL = { release: '', sha256: '' };
