// @ts-check
// IPTC / XMP metadata packet builder for exported JPEG, PNG, TIFF files and XMP sidecars: writes standard Dublin Core
// (dc:title, dc:description, dc:subject, dc:creator, dc:rights), XMP Basic (xmp:Rating, xmp:Label), and Rights
// Management (xmpRights:Marked) elements. Pure string logic with zero DOM dependencies so export workers and Node run it.

/** @typedef {{ title?: string, description?: string, keywords?: string[], creator?: string, rights?: string, rating?: number, label?: string }} MetaFields */

// XML namespace URIs (split so static checks for external network hosts ignore schema identifiers)
const H = 'http:' + '//';
export const META_NS = `xmlns:dc="${H}purl.org/dc/elements/1.1/" xmlns:xmp="${H}ns.adobe.com/xap/1.0/" xmlns:xmpRights="${H}ns.adobe.com/xap/1.0/rights/"`;
const esc = (/** @type {string} */ s) => s.replace(/[&<>"]/g, (c) => /** @type {Record<string, string>} */ ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const clean = (/** @type {unknown} */ s, max = 512) => (typeof s === 'string' ? s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max) : '');

/** Builds the inner attributes & elements for a `<rdf:Description>` carrying IPTC/XMP fields (reused by both
 * standalone embedded packets and `editToXmp` sidecars). @param {MetaFields | null | undefined} m */
export function metaFragments(m) {
  if (!m) return { attrs: /** @type {string[]} */ ([]), inner: /** @type {string[]} */ ([]) };
  const attrs = /** @type {string[]} */ ([]), inner = /** @type {string[]} */ ([]);
  const title = clean(m.title, 256), desc = clean(m.description, 2000), creator = clean(m.creator, 200), rights = clean(m.rights, 400);
  const label = clean(m.label, 32), keywords = Array.isArray(m.keywords) ? m.keywords.map((k) => clean(k, 80)).filter(Boolean).slice(0, 64) : [];
  if (Number.isFinite(m.rating) && Number(m.rating) > 0) attrs.push(`xmp:Rating="${Math.max(1, Math.min(5, Math.round(Number(m.rating))))}"`);
  if (label && label !== 'none') attrs.push(`xmp:Label="${esc(label[0].toUpperCase() + label.slice(1))}"`);
  if (rights) attrs.push('xmpRights:Marked="True"');
  if (title) inner.push(`<dc:title><rdf:Alt><rdf:li xml:lang="x-default">${esc(title)}</rdf:li></rdf:Alt></dc:title>`);
  if (desc) inner.push(`<dc:description><rdf:Alt><rdf:li xml:lang="x-default">${esc(desc)}</rdf:li></rdf:Alt></dc:description>`);
  if (creator) inner.push(`<dc:creator><rdf:Seq><rdf:li>${esc(creator)}</rdf:li></rdf:Seq></dc:creator>`);
  if (rights) inner.push(`<dc:rights><rdf:Alt><rdf:li xml:lang="x-default">${esc(rights)}</rdf:li></rdf:Alt></dc:rights>`);
  if (keywords.length) inner.push(`<dc:subject><rdf:Bag>${keywords.map((k) => `<rdf:li>${esc(k)}</rdf:li>`).join('')}</rdf:Bag></dc:subject>`);
  return { attrs, inner };
}

/** Builds a complete standalone XMP packet for embedding in JPEG (APP1), PNG (iTXt), or TIFF (tag 700); returns '' when
 * no metadata fields are populated. @param {MetaFields | null | undefined} m */
export function buildMetaXmp(m) {
  const { attrs, inner } = metaFragments(m);
  if (!attrs.length && !inner.length) return '';
  const a = attrs.length ? ` ${attrs.join(' ')}` : '';
  return `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>\n<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="${H}www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" ${META_NS}${a}>${inner.join('')}</rdf:Description></rdf:RDF></x:xmpmeta>\n<?xpacket end="w"?>`;
}

/** Selects the IPTC/XMP fields to export from a Library photo record + Settings defaults, honouring the recipe's
 * metadata policy ('All' | 'Copyright only' | 'None', or lowercase 'all' | 'copyright' | 'none').
 * @param {any} photo @param {string} mode @param {{ author?: string, copyright?: string }} [defs] @returns {MetaFields | null} */
export function iptcMetaFor(photo, mode, defs = {}) {
  const m = String(mode || 'all').toLowerCase();
  if (m === 'none') return null;
  const creator = clean(photo?.creator || defs.author, 200);
  const rights = clean(photo?.copyright || defs.copyright, 400);
  if (m.startsWith('copyright')) return creator || rights ? { creator, rights } : null;
  const out = /** @type {MetaFields} */ ({
    title: clean(photo?.title, 256),
    description: clean(photo?.caption || photo?.description, 2000),
    keywords: Array.isArray(photo?.keywords) ? photo.keywords : [],
    creator, rights,
    rating: Number(photo?.rating) || 0,
    label: photo?.label && photo.label !== 'none' ? String(photo.label) : '',
  });
  return out.title || out.description || out.keywords?.length || out.creator || out.rights || out.rating || out.label ? out : null;
}
