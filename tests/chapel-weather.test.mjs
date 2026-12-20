// The weather at the chapel's north window (frontend/chapel/atmosphere.js weatherKind), without a browser: read from
// the Briefing's plain-English line, in any form of its words (rainy, raining, showers, thunderstorms, flurries,
// snowy, partly cloudy, foggy) and never from weather it says will not come ("no rain expected", "without snow",
// "rain-free", "free of fog"; a "no" reaches to the end of its clause, or to a "but", "and" or "then"). Snow shows
// over rain and rain over cloud; anything else (sunny, fair, dry, a line that is no weather at all) is clear. Every
// sentence here is invented.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { weatherKind } from '../frontend/chapel/atmosphere.js';

/** @param {Record<string, string>} cases the sentence and the kind it reads as */
const reads = (cases) =>
  assert.deepEqual(Object.fromEntries(Object.keys(cases).map((s) => [s, weatherKind(s)])), cases);

test('every form of the words', () => {
  reads({
    Rainy: 'rain',
    'Rainy evening': 'rain',
    'Raining on and off': 'rain',
    'Rainfall easing': 'rain',
    Showers: 'rain',
    'A showery afternoon': 'rain',
    'Drizzly at times': 'rain',
    'Drizzling first': 'rain',
    'A downpour around noon': 'rain',
    'Stormy night': 'rain',
    'Thunderstorms likely': 'rain',
    'Thundery spells': 'rain',
    'Snowy': 'snow',
    'Snowing by evening': 'snow',
    'Snow flurries overnight': 'snow',
    'Light flurries': 'snow',
    'Sleet at first': 'snow',
    'Hailstorms possible': 'snow',
    'A blizzard warning': 'snow',
    'Partly cloudy': 'cloudy',
    'Clouds building': 'cloudy',
    'Foggy start': 'cloudy',
    'Misty and mild': 'cloudy',
    'Hazy sunshine': 'cloudy',
    Overcast: 'cloudy',
  });
});

test('none that it says will not come', () => {
  reads({
    'No rain expected today': 'clear',
    'No rain expected today, but snow later': 'snow',
    'Not raining now': 'clear',
    'Dry and without rain': 'clear',
    'A rain-free week': 'clear',
    'Rain free until the weekend': 'clear',
    'Free of fog by noon': 'clear',
    'No chance of any snow': 'clear',
    'Neither rain nor snow': 'clear',
    'No rain or snow': 'clear',
    'No snow, only rain': 'rain',
    'No wind and heavy rain': 'rain',
    'No rain until 18:00 then showers': 'rain',
    'Rain, not snow': 'rain',
    'No clouds tonight': 'clear',
  });
});

test('snow over rain over cloud; anything else is clear', () => {
  reads({
    'Partly cloudy with a chance of rain': 'rain',
    'Rain turning to snow': 'snow',
    'Snow showers': 'snow',
    'Rain from 15:00 to 17:00. Clear by morning.': 'rain',
    'Storms until 21:00.': 'rain',
    'Dry tonight.': 'clear',
    'Sunny and fair': 'clear',
    'A rainbow over the hills': 'clear',
    'Set a place for the weather': 'clear',
    '': 'clear',
  });
});
