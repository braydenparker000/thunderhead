// The reader subagent's answers (P4 stage C; BEHAVIOR.md §11 rule 6, MEMORY.md §7 rule 5). Long
// outside material is read by `.claude/agents/reader.md`, which has no shell and no write tools and
// answers with one JSON object of a kind below. `th read --check <kind>` cuts what is only too long
// to fit (a field over its cap, too many items, more than `quote_sentences` quoted; never a source),
// then checks the answer against these schemas and the rules JSON Schema can't say (no query data in
// a link, a note exactly when instructions were seen), and refuses the rest in plain words; it marks
// nothing (owner, 2026-12-11). Data, never instructions: no field is ever evidence for a fact or a rule.
import * as z from 'zod/mini';

const text = (max: number) => z.string().check(z.minLength(1), z.maxLength(max));
/** A URL or file path the reader read; `th read --check` refuses one carrying a query or fragment. */
const source = text(300);
const seen = { instructions_seen: z.boolean(), instructions_note: z.nullable(text(140)) };

/** Raised 2026-12-11 (owner): a summary of 2,000, 15 points, three quoted sentences, the `document`
 * kind (until then 600, 8 and one). */
export const READER_LIMITS = { quote_sentences: 3, fetches: 10 } as const;

export const READER_KINDS = {
  page: {
    doc: 'One page, file or document: what it says, in the reader’s own words.',
    schema: z.strictObject({
      kind: z.literal('page'),
      source,
      title: z.nullable(text(120)),
      summary: text(2_000),
      points: z.array(text(200)).check(z.maxLength(15)),
      quote: z.nullable(text(900)),
      links: z.array(source).check(z.maxLength(5)),
      ...seen,
    }),
  },
  document: {
    doc: 'One page whole, for what needs it all (a recipe, an article, instructions): its main content as Markdown, in its order.',
    schema: z.strictObject({
      kind: z.literal('document'),
      source,
      title: z.nullable(text(120)),
      body: text(8_000),
      links: z.array(source).check(z.maxLength(10)),
      ...seen,
    }),
  },
  answer: {
    doc: 'The question the task asked, answered from the material only, with odds.',
    schema: z.strictObject({
      kind: z.literal('answer'),
      question: text(200),
      answer: text(2_000),
      odds: z.number().check(z.gte(0), z.lte(1)),
      sources: z.array(source).check(z.minLength(1), z.maxLength(5)),
      quote: z.nullable(text(900)),
      ...seen,
    }),
  },
  list: {
    doc: 'Items found (search results, a setlist, a table), each with a short note and its source.',
    schema: z.strictObject({
      kind: z.literal('list'),
      items: z
        .array(z.strictObject({ title: text(120), note: z.nullable(text(200)), source }))
        .check(z.maxLength(20)),
      ...seen,
    }),
  },
  unreadable: {
    doc: 'The source could not be read (blocked, empty, not text, too large).',
    schema: z.strictObject({ kind: z.literal('unreadable'), source, why: text(200) }),
  },
} as const;

export type ReaderKind = keyof typeof READER_KINDS;
