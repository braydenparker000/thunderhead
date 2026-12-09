// @ts-check
// Bringing looks in (as boards/LooksPlate.js IMPORT does, with the same app modules and rules): `.cube` tables become LUTs,
// Lightroom presets (`.xmp`) become styles of the owner's own, a `.zip` pack is opened and every look inside brought in,
// remembering its pack and group; one already here is not kept twice. A `.zip` of camera profiles (.dcp) is the profile set. Resolves with a line saying what happened.
import * as deps from '../editor/deps.js';

/** Asks for files and brings them in. @returns {Promise<string>} */
export function importLooks() {
  return new Promise((res) => {
    const i = document.createElement('input');
    i.type = 'file'; i.multiple = true; i.accept = '.cube,.xmp,.zip';
    i.addEventListener('change', async () => res(await bring([...(i.files || [])])));
    i.addEventListener('cancel', () => res(''));
    i.click();
  });
}
/** @param {File[]} picked */
export async function bring(picked) {
  const [kept, xmp, pack] = await deps.looksImport();
  let cubes = 0, mine = 0, here = 0, other = 0, profiles = 0;
  const not = /** @type {string[]} */ ([]), files = /** @type {[any, string?, string?][]} */ ([]);
  for (const f of picked) {
    if (!/\.zip$/i.test(f.name)) { files.push([f]); continue; }
    try {
      const inside = await pack.unpack(f), dcps = inside.filter((/** @type {any} */ e) => /\.dcp$/i.test(e.name)).length;
      // a zip with camera profiles in it (.dcp) is the profile set (engine/profiles.js): kept whole on this phone, in place
      // of the one before, and read when a photo is next opened. Its look files belong to its profiles, so they are not styles.
      if (dcps) { await deps.keepProfiles(await f.arrayBuffer()); profiles += dcps; continue; }
      for (const e of inside) if (/\.(xmp|cube)$/i.test(e.name)) files.push([e, f.name.replace(/\.zip$/i, ''), e.path.split('/').slice(0, -1).pop() || '']); else other++;
    } catch (e) { not.push(`${f.name}: ${/** @type {Error} */ (e).message}`); }
  }
  const existing = new Set((await deps.styles.list()).map((/** @type {any} */ s) => `${s.name}|${s.group || ''}`));
  for (const [f, from, folder] of files) {
    try {
      if (/\.xmp$/i.test(f.name)) {
        const xml = f.size <= xmp.XMP_MAX_BYTES ? await f.text() : '';
        const modern = xml ? deps.xmpStyle(xml, f.name) : null;
        if (modern) {
          const grp = from ? (modern.group || folder || from) : (modern.group || '');
          const key = `${modern.name}|${grp}`;
          if (existing.has(key)) { here++; continue; }
          existing.add(key);
          await deps.styles.saveStyle({ ...modern, ...(grp ? { group: grp } : {}) });
          mine++; continue;
        }
        const look = xml ? xmp.lookOfXmp(xml, f.name) : null;
        if (!look) { not.push(`${f.name}: not a preset this editor reads`); continue; }
        if (await kept.addMine(look.name, look.st, { pack: from, group: from && (look.group || folder), once: true })) mine++; else here++;
      } else if (/\.cube$/i.test(f.name)) { if (await kept.addCube(f, { pack: from, group: folder })) cubes++; else here++; }
      else not.push(`${f.name}: only .cube, .xmp and .zip`);
    } catch (e) { not.push(`${f.name}: ${/** @type {Error} */ (e).message}`); }
  }
  return [profiles ? `${profiles} camera profile${profiles === 1 ? '' : 's'} kept on this phone: open the photo again to see them` : '', cubes ? `${cubes} LUT${cubes === 1 ? '' : 's'} added` : '', mine ? `${mine} style${mine === 1 ? '' : 's'} added` : '', here ? `${here} here already` : '',
    not[0] || '', not.length > 1 ? `${not.length - 1} more not read` : '', other ? `${other} other file${other === 1 ? '' : 's'} left` : ''].filter(Boolean).join(' · ') || 'Nothing brought in';
}
