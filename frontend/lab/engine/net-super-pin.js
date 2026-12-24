// @ts-check
// Which Supercell the app runs, or none. Its trained weights are private: they are never in this repository, only this
// name and fingerprint of the file that holds them, which lies in the owner's private bucket under nets/<release>/ and is
// read by the signed-in phone alone (net-super-store.js; API.md §11.32). With no release named nothing is fetched and
// Anvil is the network, as before.
// When one is named or changed, the small pictures Anvil cleaned must go too: photos/app/copy-kept.js `V`, one more.

/** @type {{ release: string, sha256: string }} `sha256`: of the whole file, in hex */
export const SUPERCELL = { release: '', sha256: '' };
