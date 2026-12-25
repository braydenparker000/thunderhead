// @ts-check
// The sensor half of the render graph in one import (docs/design/EDITOR-ARCHITECTURE.md §1.2): importing this registers
// raw, scene, detail and proxy. `sceneAt(level)` is the node the geometry node (WP3's warp) reads at a level: the detail
// tiles at L0 (scene-linear, packed), the resident copies above.
import './raw.js';
import './scene.js';
import './detail.js';
import './proxy.js';

/** The sensor nodes' ids. */
export const SENSOR_NODES = Object.freeze(['raw', 'scene.l0', 'drawn.l0', 'detail.l0', 'proxy']);
/** What the picture side reads at a level. @param {number} level */
export const sceneAt = (level) => (level === 0 ? { id: 'detail.l0', level: 0 } : { id: 'proxy', level });
export { remember, forgetPhoto } from './sensor-photo.js';
export { forgetBlocks } from './scene.js';
