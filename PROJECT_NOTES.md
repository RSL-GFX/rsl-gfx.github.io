# SPL Studio: project notes (handoff)

Read this first in any new chat about SPL Studio, GFX or Captions.

## Sites (GitHub Pages, org `RSL-GFX`)
| Site | URL | Repo | Main file |
|---|---|---|---|
| **SPL Studio** home (two cards: GFX, Captions) | https://rsl-gfx.github.io | `RSL-GFX/rsl-gfx.github.io` | `index.html` |
| **GFX** (match graphics) | https://rsl-gfx.github.io/gfx.html | `RSL-GFX/rsl-gfx.github.io` | `gfx.html` (moved from index.html; data in `data/`, auto-updated by a GitHub Action every 10 min: rebase before pushing) |
| **Captions** | https://rsl-gfx.github.io/subtitles/ | `RSL-GFX/subtitles` | `index.html`, `js/` |

- All three share one team password gate (SHA-256 hash in `<meta name="rsl-pass">`, stored in localStorage `rsl-pass`).
- Naming: big brand **SPL Studio**; tools are **GFX** and **Captions** (each shows "← SPL Studio" link). No club names in generic UI copy.
- Fonts: Lama Sans only (Arabic too). Arabic-capable files: `LamaSans-Medium.otf`, `Light`, `MediumCondensed`, `BlackCondensed`, `ExtraBoldExpanded`, `BlackExpanded`.
- Captions page self-reloads when a newer build exists (`<meta name="spl-build">` + `?v=` on JS). Bump the build number on every push.

## Captions: how it works (all on the user's computer, nothing uploaded; user decided NO cloud)
Chrome/Edge with WebGPU required (Safari reloads the tab from memory pressure; phones not supported).
1. Decode audio 16 kHz mono.
2. **Voice detector** (`js/vad-worker.js`, Silero VAD + bundled onnxruntime-web in `js/vendor/ort/`, CPU) → exact speech segments.
3. **Speech-to-text** (`js/asr-worker.js`, Whisper large-v3-turbo timestamped via transformers.js 4.3.2, WebGPU). transformers.js silently defaults to English if no language is given, so we **detect language per 30 s window** ourselves (`detectLang`).
4. `core.js`: `cleanWords` → `groupWords` (short: ≤40 chars, ≤4 s, complete phrases) → `snapToSpeech` (moves line start/end onto VAD boundaries; Whisper word times drift up to ~1 s) → `retime` (hold 0.5 s after speech, close gaps < 0.8 s, no overlaps).
5. Translation with WebLLM (Qwen3.5 9B / 4B / 2B auto-picked by memory, steps down if loading fails). Prompt in `core.js` `buildPrompt`: football terms, Saudi name mishearings, broken-English-by-meaning, chant names. Short videos: one caption per item with context.
6. Caption language is automatic: Arabic speech → English captions; otherwise Arabic captions.
7. Burn-in export with mediabunny (`js/captions.js`, vendored): **house style = Lama Sans Medium, white, on a 70% black rounded box, always one line** (shrinks to fit). Per-format defaults: 9:16 size 4.6% of width at 72% height; 4:5 4.4% at 79%; 16:9 1.75% at 88%. Users can only change language, size and position (+ reset). No final full stop.
8. Chat ("Fix it in chat"): plain-language corrections → JSON ops (replace/set/retranslate/shift/delete), with Undo. Name fixes saved to a hidden glossary.
9. Manual editing list is behind the "✎ Edit lines manually" toggle (closed by default).

Tabs: **Short video** (first, default: captions on video) and **Long video** (audio → AR/EN SRT + TXT).

## Test results (19 Dec 2026, on the owner's Mac in Chrome)
- `Reels05.mp4` (English, 9:16, Demiral): Arabic captions good; timing on speech onsets. Approved direction.
- `DNA_Ittihad.mp4` (Arabic, 4:5): now detected as Arabic → English captions; understandable but rough on chants/commentary. Owner said Arabic→English can be edited manually.
- Debug: raw words in localStorage `spl-debug-words`; project in `spl-project`.

## Open items / ideas
- Test on a real ThinkPad in Chrome (auto model choice is untested there).
- Arabic→English quality on noisy Saudi-dialect audio.
- Long-video tab: apply the same VAD snapping (already used) and re-check.

## Crop & Cut (`crop/`, https://rsl-gfx.github.io/crop/)
- 16:9 in, 9:16 / 4:5 / 1:1 / 16:9 out, all in the browser (WebGPU, mediabunny). Same password gate. Bump `spl-build` and every `?v=` together on each push.
- Fast balls: the ball finder misses a blurred ball, so `js/movers.js` also lists, 25 times a second, small bright things that moved against the stadium (picture before, now and after, camera movement taken out). `flights` in `core.js` keeps the runs with a steady speed and direction, and `withFlights` adds them to what the ball finder saw. This works on any clip and is the first thing to look at when a new clip fails, before adding rules for one kind of play.
- The editor opens at once and tracking runs behind it. `js/tracker.js` starts up to 4 `scan-worker.js` (each reads a stretch: cuts, camera movement, small white things on the grass at 25 Hz) and one `ball-worker.js` (RF-DETR Nano on picture pieces at about 8 Hz, `models/`).
- `js/motion.js` undoes the camera pan with a full perspective match, `js/spots.js` finds ball-like spots, `js/core.js` links the ball, plans the camera and holds the timeline logic, `js/export.js` renders.
- The frame always follows the ball; there is no Manual switch. Dragging the frame adds a framing point. The weights in `linkBall` were set on several real goals: re-check them all if you change one.
- Several videos on one timeline: `S.videos[]` in `app.js`, each clip has `v` (which video). Each video is followed once, on its own. Export keeps one steady frame rate and one sound rate.
- What is not the ball: paint and logos stand still in the stadium or on the screen (`fixed`, `flat`, `logo` in `linkBall`). A ball waiting for a free kick or corner also stands still, but it is round, looks like a ball, and comes and goes (`rest`). Every clip should be checked after the shot: the penalty spot is the classic trap.
- Sound: every cut crosses over for `FADE` (0.5 s, `core.js`), equal power, using the sound beyond the trim, or the last bit mirrored where the video ends (`grab` in `export.js`). A split with nothing removed plays on untouched. The preview does nearly the same with player volumes.
- Close-ups follow the player (`crowdX`), unless the ball is clearly in play or the next shot is open play (set pieces).
- Cuts: a big picture change counts only if no camera movement explains it (`scan-worker.js`), so grass-to-grass cuts are found.
- Drafts (`js/drafts.js`) live in the browser's IndexedDB, videos included. Older drafts with one video still open.
- The title over the editor is an input: it names the edit, the draft and the downloads (`setName` in `app.js`).
- RSL bug: one full-size transparent PNG per format in `bugs/`; replace a file and bump `?v=` in `loadBug` to change it. `bugs/icon.png` is the logo cut out of them, for the switch.
- Standing balls: of two that lie still, the one nearer the middle wins (`main` in `linkBall`); the spare on its cone is further out. Corners with a ball too small to be sure of: `setPiece` in `core.js` stays on the taker while the picture rests, and lets go when the camera swings towards the players. The same wide picture before the close-up gets the same place.
- Understanding the play: `js/goal.js` looks for the goal (posts and crossbar) five times a second and `findGoal` agrees on one place per shot. With a goal in the picture, weak ball sightings far from it count less, a ball that enters it in the last wide shot before a celebration is home (`home`), and while the ball can't be seen the frame stays with the players in front of the goal (`boxX`). A close-up followed by a wide shot that swings to the goal at once starts on the player who crosses (`setPiece`).
- Ball first, context second (asked for by m27): while the ball is seen, the frame follows it. The goal and the players only fill the gaps (`blind` in `targetPath`), and a gap between two sightings in about the same place is not filled either (`held`). `ending` needs a few seconds of close-ups after the shot (`party`): one short close-up is not a celebration. `shotIn` finds the moment a ball flying at the goal goes in, also when nobody can see it in the net.
- Check changes with samples dumped from the real page (its own ball finder), not only with an offline copy: small differences between the two hid a bad start of a clip once. Compare with the version that is live, second by second, before publishing.
- Motion graphics (`js/graphics.js`, pictures in `gfx/`, numbers in `js/graphics-data.js`): the league's goal / assist / save of the week templates and the name tag, redrawn from m27's After Effects render (MOV with transparency). Every position was measured per original frame at 25 fps; `at()` draws a smooth curve through them, so 50 fps clips get real in-between frames. Compare with the original render frame by frame after any change. The name tag holds longer when the graphic is stretched (`HOLD`), the title always takes 2 s.
- Graphics live in `S.gfx` (timeline seconds), lie above the clips on the timeline (`--g` pushes the clips down), stay with their picture when clips are cut or moved (`carryAlong`), and keep a place per video size (`pos[fmt]`). Default places for 4:5, 1:1 and 16:9 (`PLACE`) are our choice: the original is 9:16 only. The Ronaldo career goals counter (`js/counter.js`, template `goals`) is measured from m27's "ronaldo 1000 2.mov": way in = the original, way out = the same backwards, any length between. `g.hits` holds the moments a goal goes in (seconds from the start of the graphic); `hit` look: only the digits that change flip, flash, ring, he jumps (no confetti and no "+1": m27 took them out). Only the top of his head is out of the box, the number is in the middle between him and the small 1000, "1000" is inside it at the middle right with "GOALS" right under it. Numbers use `ExpandedNumbers.otf` (the 1 with a base), as m27 asked. In 16:9 it covers the corner logo too. Goal 1000 (`js/thousand.js`) has its own full-screen moment: all digits spin, the box bursts open, 1000 slams in, one shine, then back into the box, where the right side says only GOALS from 1000 on (`FULL` frames at best, `LEAST` at least). The panel has one tile per template (`OFFERED` in `app.js`); goal / assist / save is a choice inside the template, not three tiles. In 16:9 the badge must cover the RSL logo in the corner of the clips. The pictures in `gfx/` are at 3x, and the preview canvas is full size, so text stays sharp. Sponsors are fixed: BSF for goal, BCare for save, none for assist (`gfx/sponsor_*`, `gfx/strip_*`). Club colours are in `CLUBS`. The tag never passes the margins: a long name makes the whole box smaller (`put` in `parts`). The plain name tag is switched off on the page until m27 sends a new design.
- Match scoreboard (`js/score.js`, template `score`): measured from m27's "scorebored.mov" (way in the same frame by frame; the template has no way out, ours is the same backwards, `BACK` times faster). `g.marks` holds goals {t, h, a} (the new score: that number flips and the emblem's petals turn once) and new minutes {t, clock}. m27 wants them fully apart: two tracks on the timeline (`lanes`), neither changes the other. The next scoreboard starts with the clubs and the score of the last one (`crop-score` in localStorage). The clock uses `ExpandedNumbers.otf` as in the brand guidelines, the template had another font. The clock always runs, and it is not drawn in 16:9 (`fits`): both asked for by m27.
- `findLogos`: a graphic at the same screen place in several shots (the RSL watermark, the score) is never the ball.
- Test cuts and goals in the real page, not only offline: the browser scales pictures a little differently, which once hid a cut.

**Free kick with a hidden ball** (`freeKick` in `crop/js/core.js`): when the shot starts at rest and a wall of 3 or more players stands still, the frame holds on the taker, who is beyond the wall seen from the goal. It leaves when the TV camera starts to swing or zoom (the kick) and reaches the near post about 1.1 s later, or at the ball if it is clearly seen before that. It does nothing if the ball is already clearly seen beyond the wall. Test clip: Batna's direct free kick against NEOM.

**Corner with a hidden ball** (`corner`): `goal.js` gives the foot of each post, so `findGoal` knows the goal line (`line`). The corner flag is where that line ends: the man standing on it far from the crowd in front of the goal is the taker. `waits` finds the kick for both corners and free kicks (the camera starts to swing or zoom). `freeKick` also takes a wall of two that stands alone on the wing. Both do nothing when the ball is clearly in sight (`inSight`) or already rolling. When changing them, test each set piece with the ball removed, mirrored, started late and with a sixth of the players missing, and check that open play never triggers them.

**Of the week** is an `intro` and one or more `tag` graphics with the same `set`; `apart` splits drafts from before.

**Scoreboard**: no way out. Only the first one in the video comes in with a movement (`inOrder` sets `on` for the others). `cutBoard` cuts one in two (`tick`: fraction of the clock, `set`: same place, size and clubs). Each has a goal waiting on it (`withGoal`), a yellow marker to drag; with the score of the start it changes nothing. `spaceOf` keeps scoreboards from overlapping.

The minute of a scoreboard belongs to its first goal (`goalOf`): the clock shows it at the marker and counts up to it (`sync` in `score.js`). `resync` keeps the clock running when a goal is added, removed or cut off; the minute always belongs to the goal marker, also while the score is unchanged; an empty minute runs from zero. `own` = typed by hand, otherwise the clock keeps running when the marker moves (`moved`). `synced: 2` marks graphics made with this rule, older ones are converted in `apart`. m27 did not want separate minute changes; only old drafts still have them. A new one starts at 0-0; the next ones start with the score the one before ended with, as long as the clubs are the same (`inOrder`), so the page asks for one score per scoreboard: the one after its goal.
- Position slider of the templates (`heightOf`, `atHeight` in `graphics.js`, `#g-pos`): up and down only, per graphic and per video size, the same `pos` that dragging on the preview sets. The intro and each name tag have their own; the parts cut from one scoreboard share theirs.
- Export and the black blocks (Dec 31): a user's 4:5 export had single frames with black 8 x 4 blocks, lined up with the output picture, so the graphics card had handed the canvas to the encoder too early. `export.js` therefore never gives the encoder a canvas: it reads the finished pixels, checks them (`blackBlocks`), and draws a suspicious frame again without the graphics card. Do not go back to `CanvasSource`. It could not be reproduced here (no graphics card), only simulated.
