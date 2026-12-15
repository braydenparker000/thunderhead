// @ts-check
// Tonight's sky from the date alone (no place): the moon's age and phase, the astronomical clock's hand
// angles, and the words for the band under the clock.

const SYNODIC = 29.530588853;
const NEW_MOON_EPOCH = Date.UTC(2000, 0, 6, 18, 14); // a known new moon

/** Days since the last new moon. */
export function moonAge(date = new Date()) {
  const days = (date.getTime() - NEW_MOON_EPOCH) / 86400000;
  return ((days % SYNODIC) + SYNODIC) % SYNODIC;
}

/** How much of the moon is lit, 0 to 1. @param {number} age */
export function moonIllumination(age) {
  return (1 - Math.cos((2 * Math.PI * age) / SYNODIC)) / 2;
}

const PHASES = [
  [1.85, 'new', 'No moon tonight', 'the Milky Way at its best'],
  [5.54, 'waxing crescent', 'Crescent moon in the west', 'and sets early in the evening'],
  [9.23, 'first quarter', 'Half moon high in the south', 'and sets near midnight'],
  [12.92, 'waxing gibbous', 'Gibbous moon in the south-east', 'and stays up until the small hours'],
  [16.61, 'full', 'Full moon rising in the east', 'and is up all night'],
  [20.3, 'waning gibbous', 'Waning moon rising late', 'and rises late in the evening'],
  [23.99, 'last quarter', 'Half moon rising at midnight', 'and rises around midnight'],
  [27.68, 'waning crescent', 'Old crescent before dawn', 'and rises before dawn'],
  [99, 'new', 'No moon tonight', 'the Milky Way at its best'],
];

/** @param {number} age */
export function moonPhase(age) {
  for (const [lim, name, line, aside] of PHASES)
    if (age < Number(lim)) return { name: String(name), line: String(line), aside: String(aside) };
  return { name: 'new', line: 'No moon tonight', aside: '' };
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const ORD = [
  '',
  'first',
  'second',
  'third',
  'fourth',
  'fifth',
  'sixth',
  'seventh',
  'eighth',
  'ninth',
  'tenth',
  'eleventh',
  'twelfth',
  'thirteenth',
  'fourteenth',
  'fifteenth',
  'sixteenth',
  'seventeenth',
  'eighteenth',
  'nineteenth',
  'twentieth',
  'twenty-first',
  'twenty-second',
  'twenty-third',
  'twenty-fourth',
  'twenty-fifth',
  'twenty-sixth',
  'twenty-seventh',
  'twenty-eighth',
  'twenty-ninth',
  'thirtieth',
  'thirty-first',
];

/** "Monday, the fourteenth of December" */
export function longDate(date = new Date()) {
  return `${DAYS[date.getDay()]}, the ${ORD[date.getDate()]} of ${MONTHS[date.getMonth()]}`;
}

/** The band's words for tonight, and the moon's age, light and phase. */
export function tonight(date = new Date()) {
  const age = moonAge(date);
  const ph = moonPhase(age);
  const lit = Math.round(moonIllumination(age) * 100);
  return {
    age,
    lit,
    phase: ph.name,
    eyebrow: `TONIGHT  ·  ${longDate(date).toUpperCase()}`,
    line: ph.name === 'new' ? `${ph.line}  ·  dark skies` : `${ph.line}  ·  ${lit}% lit`,
    sentence:
      ph.name === 'new'
        ? 'No moon tonight, so the Milky Way is at its best once twilight ends.'
        : `The Moon is ${ph.name === 'full' ? 'full' : ph.name.endsWith('quarter') ? `at ${ph.name}` : `a ${ph.name}`}, ${lit}% lit, ${ph.aside}.`,
  };
}

/** Hand angles for the 24-hour dial: noon at the top, sunrise on the viewer's left, turning clockwise. */
export function clockAngles(date = new Date()) {
  const H = date.getHours() + date.getMinutes() / 60 + date.getSeconds() / 3600;
  const age = moonAge(date);
  const moonH = (((H - (age / SYNODIC) * 24) % 24) + 24) % 24;
  const phi = (/** @type {number} */ h) => ((h - 12) / 24) * Math.PI * 2;
  return { sun: -phi(H), moon: -phi(moonH), age };
}

/** Index of the moon-ball sprite (k * 15 deg about the hand; dark face toward us at 90, full at 270).
 *  The ball turns backwards through the set so its lit side faces the Sun hand: waxing lit on the right. */
/** @param {number} age */
export function moonSpriteIndex(age, count = 24, stepDeg = 15, newDeg = 90) {
  const deg = newDeg - (age / SYNODIC) * 360;
  return Math.round((((deg % 360) + 360) % 360) / stepDeg) % count;
}
