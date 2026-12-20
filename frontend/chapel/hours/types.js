// @ts-check
// `h`, the context the Book of Hours' parts share: createHours (hours.js) makes it once and hands it to each part
// (hours/media.js, foot.js, sheets.js, find.js) and to each tap's handler (hours/taps/). Types only.

/** @typedef {import('../bookview.js').BookView} BookView */
/** @typedef {import('../book.js').Item} Item */
/** @typedef {import('../book.js').PageHit} PageHit */
/** @typedef {import('../book.js').TableGroup} TableGroup */

/**
 * What home gave the book, what it loaded once, its view, its live state and its parts. Parts read it when they act,
 * not when they are made: `page`, `gone`, `items` and `groups` are live, and `media`, `foot`, `sheets` and `find` are
 * set in that order as createHours makes them.
 * @typedef {object} HoursContext
 * @property {import('../chapel.js').Chapel} chapel the renderer
 * @property {any} scene the release's scene (`live.book`, `press`)
 * @property {HTMLCanvasElement} canvas where the hand touches the pages
 * @property {HTMLFormElement} ask home's ask bar (`requestSubmit` sends)
 * @property {HTMLTextAreaElement} q home's textarea: what is written on the line
 * @property {() => boolean} open the book is open and takes the hand
 * @property {(to: 'L' | 'R' | 'T') => void} turn turns to the Briefing, this day or the Table
 * @property {(id: string) => void} thread opens a past conversation
 * @property {() => void} plain shows the plain page
 * @property {() => void} room leaves the book for the room
 * @property {((path: string) => Promise<Blob>) | undefined} blob a release file (the stamp's sprites)
 * @property {(() => void) | undefined} onSeal the seal is made
 * @property {typeof import('/th/chat/index.js').current} current th/chat's conversation and its `ops`
 * @property {typeof import('/th/client.js').signedIn} signedIn runs a call with the session's token
 * @property {typeof import('/th/motion.js').haptic} haptic
 * @property {typeof import('/th/attach/state.js') | null} attachState what is picked for the next message
 * @property {() => Promise<typeof import('/th/attach/show.js') | null>} loadShow th/attach/show.js, loaded once
 * @property {() => Promise<typeof import('/th/attach/sheet.js') | null>} loadSheet th/attach/sheet.js, loaded once
 * @property {(act: string) => void} runAttachAct an attach action, synchronous once the sheet module is loaded
 * @property {(msg: string, opt?: any) => void} notify a toast
 * @property {(t: EventTarget, type: string, fn: any, opt?: any) => void} on a listener, removed on destroy
 * @property {(fn: () => void) => void} teardown `fn` runs on destroy (with the listeners, last added first)
 * @property {BookView} view the pages (bookview.js)
 * @property {'R' | 'L' | 'T'} page the page up: this day, the Briefing or the Table
 * @property {boolean} gone destroyed
 * @property {Item[]} items the conversation as last written
 * @property {TableGroup[]} groups the Table as last written
 * @property {() => void} syncChrome writes home's live chrome (OTR, status, #about, #cmdhint, settings, motion) onto the page
 * @property {import('./items/index.js').Lib} lib the normal chat's own functions (parse, label, citeHref, usable, chip,
 *   tapFor, meta, revealMs)
 * @property {() => Record<string, string | boolean>} prefs the settings the book honours, read now (hours.js PREFS)
 * @property {() => boolean} motion the phone asks for reduced motion, now
 * @property {Media} media hours/media.js
 * @property {Foot} foot hours/foot.js
 * @property {Sheets} sheets hours/sheets.js
 * @property {Find} find hours/find.js
 */

/** @typedef {ReturnType<typeof import('./media.js').createMedia>} Media */
/** @typedef {ReturnType<typeof import('./foot.js').createFoot>} Foot */
/** @typedef {ReturnType<typeof import('./sheets.js').createSheets>} Sheets */
/** @typedef {ReturnType<typeof import('./find.js').createFind>} Find */

/** A tap: CSS pixels from the canvas's corner, and `view.hit` there (a page and page units, or null).
 * @typedef {{ cx: number, cy: number, hit: ReturnType<BookView['hit']> }} Tap */

/**
 * A tap's handler (hours/taps/): the PageHit of its kind (for a foot tool or the writing line matched only by its
 * place, the box of that place), the context and the tap.
 * @template T
 * @typedef {(hit: T, h: HoursContext, tap: Tap) => void} TapHandler
 */

/** Handlers by PageHit kind. @typedef {{ [K in PageHit['kind']]?: TapHandler<Extract<PageHit, { kind: K }>> }} Taps */

export {};
