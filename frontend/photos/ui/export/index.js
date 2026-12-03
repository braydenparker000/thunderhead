// @ts-check
// The Export screen's module (docs/design/EDITOR-ARCHITECTURE.md §3.1): loading it registers the router's `export`
// screen, over the shell's stub.
import { registerExport } from './screen.js';

registerExport();
