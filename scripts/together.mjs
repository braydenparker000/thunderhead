#!/usr/bin/env node
// Runs the commands given at once (each one argument, through the shell, node_modules/.bin on the path as npm has it),
// prints each one's output whole when it ends, and fails if any failed: the Worker's type check, lint, binding check
// and tests beside each other in CI (the same four `npm test -w backend` runs one after another).
import { spawn } from 'node:child_process';

const cmds = process.argv.slice(2);
const one = (cmd) => new Promise((resolve) => {
  const t = Date.now(), p = spawn(cmd, { shell: true, env: process.env });
  let out = '';
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  p.on('close', (code) => { console.log(`\n$ ${cmd}  (${((Date.now() - t) / 1000).toFixed(1)} s, ${code === 0 ? 'ok' : `exit ${code}`})\n${out.trimEnd()}`); resolve(code ?? 1); });
  p.on('error', (e) => { console.log(`\n$ ${cmd}: ${e.message}`); resolve(1); });
});
const codes = await Promise.all(cmds.map(one));
process.exit(codes.some((c) => c !== 0) ? 1 : 0);
