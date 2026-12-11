#!/usr/bin/env node
// PostToolUse hook (RUNTIME.md §6.5). Live progress: while the chat session reports `working`, a Bash
// call's description becomes the presence note, at most one every 3 s.
// It never blocks and prints nothing; with TH_ROLE unset (the owner's own Claude Code) it does nothing.
//
// It no longer marks the session after outside text (owner, 2026-12-11: "cut all of the pre cautious
// coding. Full capability."): reading a page, a mail or a song's tags changes nothing the session may
// do afterwards. The four floors (deleting, money, access, reaching people) still go through a card.
import {readInput, runTh} from './lib/hook-io.mjs';
import {getState, setState} from '../cli/lib/state.mjs';

const PROGRESS_EVERY_MS = 3_000;

const role = process.env.TH_ROLE || '';
const input = role ? readInput() : null;
if (role && input) {
  try { run(input); } catch { /* progress notes are best effort */ }
}

function run(input) {
  const description = input.tool_name === 'Bash' ? String(input.tool_input?.description ?? '').trim() : '';
  if (role === 'chat' && description && getState('status')?.state === 'working') {
    const last = getState('progress_at', 0);
    if (Date.now() - last >= PROGRESS_EVERY_MS) {
      setState('progress_at', Date.now());
      runTh(['status', 'working', '--note', description.slice(0, 140)], {timeoutMs: 8_000});
    }
  }
}
process.exitCode = 0;
