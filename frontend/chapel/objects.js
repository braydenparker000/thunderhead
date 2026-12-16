// @ts-check
// The chapel's objects and what each opens (chapel/home.js): the names the renders give the objects (scene.json's
// `moves`, by object) and the apps of the registry (th/registry/apps.js) they lead to. The Book of Hours opens in
// the room itself: today's conversation, the Briefing and the Table on its pages (chapel/hours.js).

/** Each object: its name and what it opens. @type {Record<string, { name: string, opens: string }>} */
export const OBJECTS = {
  astra: { name: 'The north window', opens: 'Astra' },
  study: { name: 'The lectern', opens: 'Study' },
  mind: { name: 'The Liahona', opens: 'The mind' },
  music: { name: 'The organ', opens: 'Music · Podcasts' },
  guitar: { name: 'The guitar', opens: 'Guitar' },
  photos: { name: 'The Alpine print', opens: 'Photos' },
  cloister: { name: 'The south doors', opens: 'The menu · Settings' },
  media: { name: 'The chest', opens: 'My Media' },
  briefing: { name: 'The Book of Hours', opens: 'The chat · The Briefing' },
};
/** The apps on their own pages, by object (registry ids). @type {Record<string, string>} */
export const PAGES = { astra: 'astra', study: 'study', guitar: 'guitar', photos: 'photos', media: 'media' };
