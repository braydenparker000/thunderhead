// A rule from the mind no longer has to repeat the owner's exact wording (owner, 2026-12-11: "cut all
// of the pre cautious coding. Full capability."). It still needs `source: 'user'` and the
// owner-device message it rests on (M4, validate.ts), so a rule is still the owner's ask, in the
// mind's words. `rule_not_owner_words` stays in the contract for old clients but is no longer raised.
import type { FactSource } from '../../../../shared/contract/memory.ts';
import type { OpContext } from './validate';

/** Kept as the one place a rule's wording would be checked; it checks nothing now. */
export function ruleInOwnersWords(
  _ctx: OpContext,
  _kind: string,
  _source: FactSource,
  _subject: string | null | undefined,
  _text: string,
  _evidence: string[] | undefined,
): void {}
