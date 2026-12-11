#!/usr/bin/env node
// StopFailure hook (RUNTIME.md §6.3): a turn ended on an API error. Claude Code ignores this hook's
// output and exit code (https://code.claude.com/docs/en/hooks, "StopFailure", read 2026-10-28); it is
// for reporting only. Input carries `error` (rate_limit, overloaded, billing_error, server_error, …).
// Reports `th status limited --error <error>` (with `--until <ms>` when the error's text gives the
// limit's reset time, lib/reset.mjs) and leaves a local mark so the Stop hook never blocks. First of
// all it marks the session limited locally and ends th's keep-alive, so the lease lapses and a new
// wake can come even when the report never reaches the Worker. The Worker tells a usage limit
// (rate_limit, billing_error) from any other API error, and says which on the phone.
import {setState} from '../cli/lib/state.mjs';
import {readInput, runTh} from './lib/hook-io.mjs';
import {resetAt} from './lib/reset.mjs';

// With TH_ROLE unset (not a mind session) it does nothing at all.
if (process.env.TH_ROLE) {
  const input = readInput() || {};
  const error = /^[a-z_]{1,40}$/.test(String(input.error ?? '')) ? input.error : 'unknown';
  const until = resetAt([input.error_details, input.message, input.last_assistant_message].filter(t => typeof t === 'string').join(' '));
  setState('limited', {error, at: Date.now(), ...(until ? {until} : {})});
  setState('status', {state: 'limited', at: Date.now()});
  setState('keepalive', null);
  runTh(['status', 'limited', '--error', error, ...(until ? ['--until', String(until)] : [])], {timeoutMs: 8000});
}
process.exitCode = 0;
