// @ts-check
// How far down the levels Starfish reaches (docs/design/EDITOR-ARCHITECTURE.md §1.4, §9.2; Settings › Rendering
// `render.starfishAt`, 2026-12-02). '100' (the default): Starfish makes the picture at 100 % and above only (L0), and a
// fitted view climbs preview → full. 'always': the fitted and zoomed-out views climb one step further, to best, whose
// L1 copy is made by the network (graph/nodes/proxy.js producer `starfish`) a tile at a time and shrunk as the better
// copy is; L2–L4 follow from it. The photo's own Method (Classic) still keeps Starfish off it.

/** @type {{ starfish: '100' | 'always' }} */
export const reach = { starfish: '100' };
/** Sets where Starfish reaches (Settings › Rendering). @param {string} at */
export const setStarfishAt = (at) => { reach.starfish = at === 'always' ? 'always' : '100'; };
