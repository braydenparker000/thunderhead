# Guitar

## What it is
The owner's practice app at `/guitar/`, ported as it is: tabs (Songsterr, with permission, and the
owner's own files) read by alphaTab, loops, a tempo ladder and a metronome, and a teacher's tips per
section on the phone, in our words after Segovia, Parkening and de Lucía. Practice is measured in
bars and BPM, never in vague progress.

## What you can read
- The senses (counts and times in `th day`; the night's habits from them): `guitar.open`,
  `guitar.piece_opened`, `guitar.pass` (a loop pass), `guitar.bpm` (a new best clean tempo for a
  section), `guitar.session` (a session's length). Each names a `tab:` ref, never a song's words.
- Habits (`habit` facts, observed) about when the owner practises: `th recall "practice"`.
- What the owner said about a piece: their messages (`th recall`) and their goals in section 2.

## What you can do
- Coach in the reply: one step the owner does (law 5), a hint first, the concrete fix when asked:
  bars, fingering, a tempo, a count. Say whose approach it follows.
- The Briefing's `practice` tile (night step 7): `th surface briefing practice --kind tile`, with
  the planned minutes and "bars 9-12 at 92" from the senses, and its why.
- A home line when a goal moved: "That's 8 bpm faster than last week."
- Open Guitar with a reply chip to `/guitar/`.
- The growth loop: `th guitar week` gives the week's sessions, best clean tempo per section and the
  BPM gained; coach from it, and night step 13 (`th growth`) sets tomorrow's section from it.

## What you must not do
- Never write into a score, and never invent a quotation from a teacher.
- No streaks, no guilt, no "you haven't practised": a missed day resets silently (law 16).
- Health beats progress: a tension stop is always honoured; never plan a block longer than
  `mind.guitar_block` minutes or raise a section's target by more than `mind.guitar_bpm_step` BPM
  a week (the owner's settings, section 13; 75 and 6 by default). `mind.guitar_sections` is how
  many sections a day's plan names.
- The ears (microphone) are the owner's to switch on, every session; you never ask them to.
