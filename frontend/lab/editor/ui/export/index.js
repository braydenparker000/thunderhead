// @ts-check
// The Export screen's module (docs/design/EDITOR-ARCHITECTURE.md §3.1): loading it registers the router's `export`
// screen, over the shell's stub or the old board in the new chrome (ui/shell/legacy.js).
import { registerExport } from './screen.js';

registerExport();
