# St Paul's

The fourth look (Settings › Appearance › Look; the owner, 2027-01-01): home is the inside of St Paul's Cathedral in London,
by candlelight, from the great doors to the high altar, to walk about in. The owner's words: "To be able to test I'll need
it live on the Thunderhead site. My end goal would be to add a 4th design option and put the apps inside of St Paul too. How
we do that is up for debate."

So this is the first step: the church on the owner's own phone, and the app one tap away over it. **Where each app stands in
the church is not decided and not built**; that is to be settled with the owner first.

It is modelled and lit in Blender (Cycles) after the real building, and built for a Galaxy A35 first. Everything in it is
true to the place as far as it is known; what is not (figures that stand in for its statues, the altar's own design) is ours
or a changed scan, named in the church's credits. The rest of the shell is Classic in its dark theme.

## What one does there

- In the church: a drag looks about, a tap on the floor walks there at a walking pace, a finger held walks faster (the
  owner: "normal walking speed no fades or anything but tapping and holding starts a sprint"). One's own place is a chair in
  the choir with the open book before it: tapped from near by, one sits down; tapped again, one gets up.
- The gold button at the foot is the whole app: a tap brings home over the church, which goes dark and still; the button is
  then at the top, and it, or Back, leads into the church again. Held, it is the ring of apps; a swipe from it is the Briefing
  (right) or the menu (left), as on any empty spot of home ([GESTURES](GESTURES.md)). A red seal on it: something waits at home.
- Whatever sends one home (a conversation or a hit in the menu, Now, the Briefing's "Waiting on you", something shared from
  another app) brings home over the church. A Settings page or an app lies over the church; nothing is
  drawn under any of them.
- The small line at the top left tells how the phone draws; a tap opens it: a test of about a minute that the phone runs on
  itself (its table can be copied; it sends nothing), and the credits.

Coming back from an app, or after a reload, one stands where one stood.

## How it is made

| Part | What it is |
|---|---|
| `frontend/pauls/church/` | the cathedral: a page of its own with its own WebGL2 code (`main.js`, `shaders.js`, `pace.js`, and `wire.js`, a worker that reads the shapes) |
| `frontend/pauls/church/page.js` | its files and its storage names, lent to it by home; opened by itself, the page goes home |
| `frontend/pauls/home.js`, `home.css` | home's part: the church in a frame of our own origin, the button, what lies over what |
| `frontend/pauls/files.js` | the release and the names of its files |

The church runs in a frame (`frame-src 'self'`) so that its code shares nothing with home's and goes whole when another look is
chosen, its memory with it. Home hands it one object (`frame.church`): `file(path)`, a file of the release signed in and
kept, and `told(kind)`, by which it says that it stands or that it cannot. Home calls `HUSH(on)` (draw nothing) and `QUIET()`
(nobody walks or looks about just now).

Each place of the walk is a finished picture all round (21 of them, six sides, up to 3072 dots a side, ASTC 10x10), laid on the
cathedral's own shapes, so that walking between two of them moves through the real building; the floor's gleams are worked
out live. A phone that cannot draw that at 900 dots across, tried twice with a rest between (the first time it may be the files
coming in), gets smaller programs by itself. It is remembered as `th-pauls-weak` ("how often:when") and the full ones are tried again after a day, then
four, nine, thirty at most (`church/pace.js`, which holds every such number).

Where one stands still, the picture is drawn anew at all the screen's dots, several laid over each other, in strips. The
floor's mirror of the church is drawn once for each of them, not for each strip; what is handed to the card unseen does not
begin it anew; and the sharp sides in view come in together. What no picture saw is plain stone in the shade (dark oak within the choir's stalls), walking and
standing alike: nothing is searched for far about, which smeared. At rest a narrow gap beside seen stone takes that stone's tone, softly, where it is all alike and no gold.

It needs WebGL2 and ASTC textures, which every phone like the owner's has. Without them, without the files, or after the
phone took the graphics away twice, home is as it was, with one line that says so.

Candle stands keep their fine form to 14 m, chandeliers to 9 m; by night iron out of reach of its own candles is dark.
`main.js` can also lay parts of the church whose light is baked onto their own surfaces (`corner=`, with `corner.js`); none of
them is in the release yet, and without that word nothing of it is asked for.

## Its files

Release `pauls-2027-01-01`: 193 files, 267 MB, by candlelight. Never in the repository or a release of the site: they live in the
private bucket under `chapel/<release>/room/` beside the other look's, and the Worker serves them to the owner's devices only
(API.md §11.31). A path becomes a name there by `named()` (`/` is `_`, `.json` ends in `_json.bin`). What one sees from where one
stands comes first (about 30 MB); on Wi-Fi the rest follows a file at a time while nobody walks; on cellular data only what one
walks to. They are kept in Cache Storage (`th-worlds-pauls`) and can be cleared in Settings › On this phone; signing out wipes
them. The code itself (about 300 KB) is kept with the app's, so the church opens without a signal once its files are there.

A file that does not come is left alone for two seconds, then four, eight … five minutes at most; after four failures in a row, of three files or more,
nothing at all is asked for meanwhile, and one line says so (`frontend/pauls/patience.js`). The church asks at every picture it
draws, so without that it would take the Worker's requests of the day, which the chat needs.

Morning, midday and evening sun are drawn too, and the code can hold several lights; they are not in this release.

The models, the light and the scripts that draw and pack them are in the private spaces repository.

## Checks

`tests/pauls.test.mjs` (the sheet's scope, the names of the files, the page's CSP, the credits, no outside host) and
`tests/pauls-browser.test.mjs` (the look in a browser with a stand-in for the church's script; every program of the real one
compiled). The size limit is in `scripts/stage.mjs` (`pauls bytes`). The church itself is looked at by eye, and its speed on the
phone.
