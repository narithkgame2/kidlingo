# Kidlingo: project guide for Claude

A Japanese learning app for young children (early readers who are not native speakers). One self-contained page,
published free on GitHub Pages, installable on iPhone/iPad (home-screen icon) and usable offline.
Private context (who it's for, family preferences): `CLAUDE.local.md` (git-ignored, never publish it).

## Commands
```bash
python3 scripts/build.py                     # src/ + audio/clips.json -> docs/ (GitHub Pages) and dist/kidlingo.html
.venv/bin/python scripts/generate_audio.py   # make missing voice clips (VOICEVOX, offline); --force remakes all; --samples 8 2 … compares voices
```
Always rebuild after editing anything in `src/`, `web/` or `audio/`. Never hand-edit `docs/` or `dist/`.
No Node or ffmpeg needed: texts are listed with macOS's built-in JavaScript (`osascript`, `scripts/texts.py`) and
clips are encoded with macOS `afconvert`. Voice setup once: `python3.12 -m venv .venv && .venv/bin/pip install -r
requirements.txt`, and unzip the VOICEVOX engine (`voicevox_engine-macos-arm64-*.vvpp`, a zip, from
github.com/VOICEVOX/voicevox_engine/releases) into `tools/voicevox_engine/` (git-ignored, ~1.9 GB). The generator starts
and stops the engine itself. Kokoro (`--engine kokoro`) remains as a fallback.
`tests/smoke.mjs` (Playwright) still works where Node is installed.

## Layout
| Path | What |
|---|---|
| `src/index.html` | Page shell (head with viewport, manifest, icons) with `/*@@STYLES@@*/ /*@@DATA@@*/ /*@@APP@@*/ /*@@AUDIO@@*/` |
| `src/styles.css` | All CSS. Tokens on `:root` (paper/ink/shu red/leaf/sun/sky/plum). Deliberately light-only and playful (it's for kids). |
| `src/data.js` | All content: `THEMES`, `PHRASES` (optional scene `sc`), `EN`, `TALK`, kana tables + `STROKES`, `romaji()`, `SPOKEN_EXTRA`, `JOURNEY`, `rowChars()` |
| `src/app.js` | Storage, audio, rewards, journey, screens, games, recording, parent mode |
| `src/art.js` | `KART`: the 59 phrase pictures, drawn in SVG by code (characters, poses, faces, skies, rooms, props); `KART.scene(n)` |
| `web/` | `sw.js` (offline), `manifest.webmanifest`, `icons/` (icon-180/192/512: a red はなまる around あ) |
| `docs/audio/` | One small .m4a per clip (named by content hash), written by the build; the page only carries the list |
| `audio/clips.json` | `{ "japanese text": base64 AAC (.m4a) }`, inlined into the build; `clips.meta.json` = engine id |
| `scripts/texts.py` | Every speakable text from `data.js` (source of truth for audio) |
| `docs/` | Built site that GitHub Pages serves (index.html, sw.js, manifest, icons, .nojekyll) |

## How the app works
- **Home = the journey**: an e-sugoroku train ride across Japan (`JOURNEY`): ほっかいどう → とうきょう → ふじさん →
  きょうと → おおさか → ひろしま → ふくおか → おきなわ, 39 stops. A stop is a topic lesson (word or phrase) or a kana row to
  trace (`h0`..`h9`, `k0`..`k9`; row 9 = わをん). Stops zig-zag down a railway; the train 🚃 waits at the next stop,
  finished stops show 1-3 はなまる (`S.stars`), later stops are locked (tap = wiggle). The big **つぎ** button opens the
  next stop. Finishing a stop the first time sets `ARRIVE`: back on the map the train rides on, and entering a new
  region says "…に ついた！" and gives a region sticker. Free play (ことば / おはなし / かく / シール) sits above the
  map; finishing a topic or row there counts for the journey too (`stopDone`).
- **Wide screens**: every screen sits in a centred `.page` (780px); the kana chart uses the full width and turns into
  the classroom 五十音表 (11 columns あ…ん, top to bottom, right to left) at ≥820px. The top bar follows the page width.
- **Screens** (`go(name, arg)`): `home`, `themes`, `phrases`, `lesson`, `kana`, `trace`, `stickers`, `parent`.
- **Word lesson**: learn cards → 5× listen-and-tap → 4× read-and-tap → memory match → "say it to Mama/Papa".
- **Phrase lesson**: learn cards → 4× なんていう？ → 3× listen → 2× read (picture answers in a 2×2 grid; family phrases,
  which have no picture, in one wide column) → shadowing with
  **hear yourself**: 🎤 records up to 6 s (`bindRecorder`, https only), 👂 replays it; a grown-up taps いえた！.
- **Daily review きょうの ふくしゅう** (2026-10-13): `reviewWords()` = up to 8 words/phrases/sound words the child has
  met: weak ones first (missed, not right twice in a row), then ones not practised for 3+ days (`S.words[k].d` = day
  of the last answer, `dayN()`). A 🔁 ふくしゅう pill floats above つぎ on home when ≥4 are due and today's review isn't
  done (`S.reviewed`). Lesson id `review` (`reviewTopic()`): listen / read / spell steps, answers from each word's own
  topic (`options`), coach intro ふくしゅう しましょう！ (`L.intro`, said before the first question by `ask`).
- **New word topics** (2026-10-13): かぞく, てんき, うごき (actions, drawn: art.js `'a:taberu'`… via `{a:…}` pictures),
  ようび (each day with the picture inside its kanji: 月🌙 火🔥 水💧 木🌳 金🪙 土⛰️ 日☀️).
- **Picture stories** (2026-10-13, `STORIES`, kind `story`): ソラの あさ, こうえんで, ソラの よる; 4 pages each, made of
  phrase pictures (`[phrase number, narration]`). Page: picture, coach reads the narration (`SPOKEN_EXTRA`), the voice
  says the line, the child says it (🎤 in the bar; first page adds じぶんで いって みましょう). Finishing: +2 はなまる.
  Listed in おはなし after the phrase topics; stop colour `.k-story`.
- **Journey**: two regions added AFTER the old goal (しこく, せんだい: the new topics + stories), so nobody's train jumps
  back. 46 stops. Never insert stops before existing ones.
- **Sync between devices** (2026-10-13): parent mode → Turn on (makes a family code XXXX-XXXX-XXXX) / Join (type the
  code on the other device). Supabase project `kidlingo-sync` (Nick's org, free plan), `scripts/sync.sql`: table
  `kl_sync` closed to the public key, functions `kl_get` / `kl_put`. `SYNC = {url, key}` in app.js (empty = "not set
  up yet"). Progress only (`syncPart`): days, words, kana, themes, stars, stickers, はなまる per device (`S.hanaDev`,
  `DEV` = random id in localStorage `kidlingo.dev`), review day. `mergeInto` never loses progress (max / union).
  Sync runs at start, 4 s after a save, and when the app goes to the background.
- **🎤 on every learn card** (2026-10-13, Nick): words, phrases and sound lessons, plus the word lessons' last step.
  Learn cards: 🎤 (and 👂 after a take) sit in the bottom bar between ◀ and ▶ (replacing the 1 / 8 count; the count
  returns where recording can't work); the grown-ups' ? moved to the end of the instruction line. A take (4 s words,
  6 s phrases, or tap again) plays back the child's voice, then the model (`bindRecorder(mic, me, recFor(w, mic))`).
  The first real take (≥ 0.8 s) of each word in a lesson earns 1 はなまる (`L.recd`, `floatHana`). Takes stay in memory.
- **Home** (2026-10-09): the four play buttons (ことば おはなし かく シール) stay pinned at the top while the journey
  scrolls (the journey scrolls inside `<main>`, so iPhone's tap-the-clock-to-top doesn't work); a round 🚃 button
  (`#toTrain`) appears above つぎ when the train's stop is out of sight and glides back to it.
- **Phrase pictures** (2026-10-09, `src/art.js`): every phrase has a picture-book scene, number `w.n` (1-59 in
  `PHRASES` order = `art/PROMPTS.md`). Same four characters everywhere (Sora, yellow T-shirt; Mama, light blue
  cardigan; Papa, green shirt; Mei, pink dress, pigtails). The one who SAYS the phrase is on the LEFT with a speech
  bubble (dots pulse; bubbles are drawn last so nothing covers them). Time of day must be obvious: morning = rising
  sun low, afternoon = high sun, evening = sunset, night = moon and stars (indoors: through the window, plus a lit
  lamp). No text in pictures. `pic()` uses the drawing when `hasArt(w)`; sizes by screen height (`.art.xl`).
  Nick may later replace them with Gemini images (prompts in `art/PROMPTS.md`, git-ignored).
- **Picture-book look** (2026-12-14, Nick: "look much better"): phrase pictures are cropped to what they are about
  (art.js `FOC`: people, speech bubbles, the sun/moon/lit lamp; 3:2, at most 1.5×; `CROP[n]` by hand: 32 keeps the
  toilet door, 45 = whole picture); `KART.scene(n, {full:1})` skips the crop. Warmer walls/floor (`WALL`). People
  drawn leaning bow and waving arms wave (`anim`, SMIL `begin="indefinite"`), started once by `playArt()` when a
  learn card or story page appears and on tap; off with reduced motion; quiz pictures stay still. On learn cards the
  picture fills the card (no inner frame) and the card centres in the free space. Word cards look the same: the emoji, colour or
  dots sit in a topic-tinted 3:2 `.panel` where a drawing would be, the word in a white row below.
- **Lessons remember where the child stopped** (2026-12-14): `S.resume[stop id]` = step, learn card, the questions
  asked (by word), score so far (`saveSpot` at every step/card; kana rows: letter, `saveRowSpot`). Opening the stop
  again continues (`spotFor`); older than `RESUME_DAYS` (3) or a missing word starts fresh; finishing removes it.
  This device only (not in `syncPart`).
- **Region backgrounds** (2026-12-14): lessons and kana writing take their journey region's colour (`regionFor`,
  `setRegion`, `#edge`): no notebook lines, soft hills, and ≥1020px wide a landmark (left) and motif (right) in the
  empty margins (`EDGE`, drawn in SVG: firs, Tokyo Tower, Fuji, torii, castle, Miyajima, yatai, palm, mikan, Tanabata).
  Nothing moves, nothing behind the lesson. Other screens keep the notebook paper.
- **Emoji phrase scenes** (`sc` in `PHRASES`, rendered by `scene()`, now only a fallback): the speaker gets the speech bubble, an arrow shows
  leaving (➡️) or coming home (⬅️), 🌅/🌇 the time of day. Used where emoji alone were ambiguous (いってきます,
  いってらっしゃい, ただいま, おかえり, ありがとう, どういたしまして, どうぞ, ごめんなさい, いいよ).
- **Stars**: lessons from first tries (`tally`; ≥85% 3, ≥50% 2, else 1); kana rows from failed checks (0 = 3, ≤2 = 2).
  Best kept. Stops finished before stars existed show 3.
- **Our family's voice** (parent mode): record any phrase (or the family's own phrases, `S.family = [{k, p, en}]`) in
  your own voice. `tidyTake` trims to the speech, evens loudness, saves a WAV in IndexedDB `kidlingo`/`voices` (key =
  text); `FAM[text]` = blob URL and `srcOf()` prefers it over the app clip while `S.settings.family` is on. Family
  phrases with a recording form うちの ことば 🏡 (`famTopic()`, id `family`) in おはなし once there are 4 (`famReady`).
  Recordings go into the progress file (`voices`, data URLs read ahead by `prepBackupVoices` so Save can share at once).
  Lessons need ≥4 words (phrases) / ≥2 (others): `lesson()` refuses fewer, `pickTargets` never loops on an empty list.
- **Khmer hints**: `KM` (data.js) = DRAFT Khmer meanings for every word and phrase (written by Claude, 2026-10-01; Nick
  must check them). Parent setting "Meaning hints" (`S.settings.hint` 'en' | 'km', default English) changes what the
  child sees behind ? (`meaning()`); parent mode shows the Khmer after the English for review. Font: Noto Sans Khmer.
- **Sound lessons** (`SOUNDS`, kind `sound`): のばす おと (long sounds ー, おかあさん, ひこうき) and ちいさい っ, journey stops
  26 and 32. Each word lists wrong spellings a child might hear (`alt`). Steps: learn (long sounds in red, one dot per
  beat, coach "てを たたいて かぞえましょう") → 5× "ただしい ほうは どれですか？" (pick the spelling) → 3× "いくつ たたきますか？"
  (count beats; `beats()` counts ー, っ and ん, joins small ゃゅょ). Distractor spellings have no audio (never spoken).
- **Writing a kana** (`trace`, Nick 2026-10-01: "correct way of writing with feedback, and 2-3 words below"): an SVG masu
  (rounded border inside the viewBox, never clipped) with KanjiVG strokes (`src/strokes.js`, `STROKE_D`, viewBox 109,
  CC BY-SA 3.0, credited in parent mode). First time: strokes animate in order, numbered, coach "かきじゅんを みましょう".
  Then stroke by stroke: green start dot + arrow; each drawn stroke is resampled (24 points) and compared with the
  expected one (`OK_DIST` .16 of the box): right → it snaps into ink; backwards → "むきが ちがいます"; a later stroke →
  "じゅんばんが ちがいます"; else "もう いちど かきましょう", and the correct stroke replays. Done after the last stroke
  (hanko, はなまる). Under the box: `KANA_WORDS` (2-3 words per kana, kana highlighted, tap to hear; ヲ has none).
  In a journey row (`RS`) mistakes count against the stars.
- **Quiz questions say the word first** (Nick 2026-10-09: "in Japanese we say the word first"): one natural sentence per
  word, coach voice, e.g. 「いぬは どれですか？」 (listen), 「ケーキ、ただしい ほうは どれですか？」 (spell), 「ケーキは いくつ
  たたきますか？」 (beats). Built by `qWhich`/`qSpell`/`qBeats` (data.js; no quotes or ！ inside, VOICEVOX would pause
  before は), listed in texts.py, read with the word's kanji for pitch (`spoken()`). `ask(q, parts)` falls back to the
  two-part version when a clip is missing (family phrases). The replay 🔊 says just the word.
- **Fits the phone** (2026-10-09): lesson buttons sit in a docked bar (`.nav-row.dock`, sticky at the bottom of `#view`);
  pictures/cards size by height too (`min(vw, vh)`); the grown-up note is a `<details>` "? For grown-ups"; match uses 4
  columns on short screens. Checked: every lesson screen fits at 390×664 (iPhone in Safari), 430×750 and iPad.
- **Rewards**: はなまる count, daily streak (にち), hanko stamp, stickers (topics, regions, kana milestones, はなまる, streaks).
- **Mastery**: a word/phrase is learned after ≥3 correct with the last 2 in a row; answers after the hint don't count.
- **State**: `localStorage` key `kidlingo.v1`: `{hana, days[], words{}, kana{}, themes{}, stickers{}, stars{},
  settings{kana, rate, sfx}}`. Additive keys only; no renames without a migration. Parent mode has **Save / Load
  progress file** (`app:'kidlingo'`; share sheet on iPhone/iPad) to move progress between devices.
- **Offline**: `sw.js` keeps the page (network first) and saves every voice clip in the background after the first
  visit (`save-clips` message from the app; clips no longer used are removed; Safari range requests get 206 replies);
  Google Fonts cached on first load; only `kidlingo-` caches. Parent mode shows "Ready offline". The web page is
  ~160 KB; `dist/kidlingo.html` (single file, opened from disk) carries the clips inline instead.
- **Child view is Japanese + pictures only.** No romaji where the child looks. English meaning only behind **?** on
  learn cards, never in games. Parent mode has English + romaji, progress, talk-together lines, settings, backup.
- Cultural rewards: はなまる, hanko, masu squares, and the e-sugoroku journey (the traditional Japanese picture board
  game of travel; Japanese children still make their own at school).
- Everyday child-life phrases, not travel phrases. Emoji illustrate words; phrases have drawn scenes (Nick: emoji
  alone were hard to understand).
- **Audio pacing**: audio that starts by itself waits `LEAD` (450 ms) after a screen appears; parts of one prompt have
  `GAP` (380 ms) between them; every clip starts with 150 ms of silence. The first tap also plays a silent sound on the
  shared `player` so iPhones allow later playback.

## Audio
- **Two voices** (Nick, 2026-10-01: "premium, not robotic", and "a coach asks first, like Speak Like a Leader"):
  the **coach** (VOICEVOX 春日部つむぎ, style 8) speaks instructions, questions and praise (`SPOKEN_EXTRA`); the **model**
  (VOICEVOX 四国めたん, style 2) speaks every word, phrase, kana and talk line. `scripts/texts.py` assigns the role.
  Every lesson step starts with the coach (`say(['どれですか？', w.k])`, `['なぞって かきましょう', k]`, …).
- VOICEVOX = free, offline, natural Japanese with real pitch accent. Its terms require a credit line per voice
  ("VOICEVOX:名前"); the build injects it (`__VOICE_CREDIT__`, from `audio/clips.meta.json`) into parent mode.
  Voices allowing commercial use were chosen on purpose (No.7, for example, is non-commercial only).
- **Natural reading** (2026-10-01): the voice never reads the child's spaces (VOICEVOX reads each space as a comma, word
  by word); `scripts/speak_as.json` gives the kanji version the voice reads (dictionary pitch accent) or `kana:` exact
  accent notation (いってきます). `generate_audio.py --check` must show only intended differences (象 ゾオ/ゾウ, 八 fixes は).
  Some kanji misread (黄色→オウショク, 何色→ナンショク, 何ですか→ナニ, 空きました→アキ, なぞって書き→ガキ): keep those in kana.
  Coach: speed 0.92, intonation 1.08; model: speed 0.86, intonation 1.0 (natural); AAC 64 kbps.
- **Speed bar 🐢 ━━●━━ 🐇** (Nick, 2026-10-01: "too fast; kids need correct pronunciation… just a bar from slow to
  fast, simple"): three stops in `S.settings.speed` (0 / 1 / 2) at the top of every lesson step (`speedBar()` inside
  `stepsBar()`) and in parent mode. 0 = the real slow take `slow:<text>` (VOICEVOX speed 0.6, pauses ×1.8), 1 = normal,
  2 = normal at 1.15×. Moving it replays the last word (`lastSaid`). Never slow clips in the browser (time-stretching
  sounds robotic); a small speed-up is clean. Old `settings.slow` migrates to speed 0. The page is ~8.7 MB (cached).
- Readings: check `/audio_query` kana when adding text. `READ_AS` fixes particle misreadings (は, へ alone; はち).
  Keep particles attached to their word (ほっかいどうに, not ほっかいどう に) or they get their own accent.
- **Polite Japanese** (Nick, 2026-10-01): instructions, questions, phrases and talk lines use です/ます forms
  (どれですか？, さわって きいて ください, おかえりなさい, ありがとう ございます). Fixed greetings stay as they are.
- Even loudness per clip, 150 ms lead-in, stored as base64 AAC; the player uses `data:audio/mp4`.
- Every string passed to `say()` must have a clip: add it to `data.js` (instructions in `SPOKEN_EXTRA`), run
  `generate_audio.py`, then `build.py` (it warns about missing clips). Device speech is only a last resort.
- If sound fails, a red muted-speaker button appears in the header with diagnostics (hidden otherwise).

## Adding content
1. Words: `['かな','emoji']` in a `THEMES` topic **and** the English in `EN[topicId]` at the same index. New topics
   also need a `TALK` entry (parent mode crashes without it), a `hue`, and a place in `JOURNEY`.
2. Phrases: `['かな','emoji','English']` (+ optional scene `{s:[...], sp, t, sub}`). Spaces between bunsetsu.
   Phrases are numbered by position, so add new ones at the END of `PHRASES` (or renumber `SC` in `art.js`), and draw
   a scene for the new number in `art.js`.
3. Katakana topics: `kata:true`.
4. Regenerate audio, build, check screenshots (phone 430px and iPad 1024px).

## Publishing
GitHub Pages serves `docs/` from `main`. Publish only on Nick's explicit go-ahead. Never commit `CLAUDE.local.md`,
`.venv/` or `voice-samples/` (all git-ignored).

## Backlog
- Long vowel (ー) and small っ listening game; stroke-order guidance (KanjiVG data); Khmer hints (Nick reviews);
  the family's own phrases and voices (see CLAUDE.local.md).
