# Sports Arena Quiz

A trivia game show for phones, in the style of the TV classic. Up to 3 people can play on their own
phones, or one person can play against two AI opponents (Coach Dave and Stats Riley). The start screen
has three question modes, each with its own questions: **Football** (the NFL), **Pop Culture** (the
1980s to today) and **Classic** (general knowledge).

**Play it:** https://605tokenpodcast-ctrl.github.io/Sports-Quiz-Game/

## Running it

```sh
npm install
npm run dev        # local dev server
npm run build      # production build in dist/
npm test           # type check plus the answer, voice and rules tests
npm run test:game  # plays a whole game in a headless browser (needs Playwright)
npm run test:browser  # every browser test: full game, laptop host, reconnect, host reload, phone layouts
```

`npm run dev` also accepts `?board=2x2` (2 categories of 2 clues, add `&dd=0` for no
Daily Double) to play a short game while testing.

## Code layout

- `App.tsx`: picks the host studio or the phone controller and lays out the host screen.
- `game/useGameController.ts`: all game state and flow (the host runs the game; phones keep a copy).
- `game/rules.ts`, `game/types.ts`: the game rules (clocks, scoring, wagers) as plain functions, and shared types.
- `host/`: the host screen's parts (scoreboard, board and Final, clue card, menus, leaderboards, results).
- `phone/PhoneScreen.tsx`: a friend's phone.
- `screen/StreamScreen.tsx`: the big-screen stream view.
- `triviaData.ts`, `triviaEngine.ts`: loading questions, building boards, checking answers.
- `utils/`, `ui/`: multiplayer connection, voice answers, sounds, leaderboard and other helpers.

## Question modes

One mode is on at a time (`game/topics.ts`), and each has its own question bank, Final Showdown clues,
history of what was played, leaderboards, Daily Drive and stage. The device remembers the last one
picked, `?mode=pop`, `?mode=classic` or `?mode=nfl` in the link picks one, and the phones that join
play what the host picked. A saved game goes on in the mode it was started in.

| Mode | Bank | Where the questions come from |
|---|---|---|
| Football | `public/questions/nfl.json` | built from NFL data every Tuesday (see "Football questions") |
| Pop Culture | `public/questions/pop.json` | written by hand in `scripts/data/topics/pop/` |
| Classic | `public/questions/classic.json` | written by hand in `scripts/data/topics/classic/` |

**Categories are thrown away.** Pop Culture and Classic started with 400 categories each, with exactly one
board column of five clues in every one. Once any clue of a category was shown, the whole category is used
up on every device that was in the game, and it doesn't come back while there is one the group hasn't
had (about 32 full games). The start screen counts what is left. Only when everything is used up do
the ones played longest ago return. The same goes for the Finals.

**New categories every week.** Claude writes new categories for both modes once a week, has them
checked by someone who hasn't seen the answers, and publishes them with a pull request. How they are
written and checked, and the file format, is in [scripts/data/topics/README.md](scripts/data/topics/README.md).
After a change there:

```sh
npm run questions:topics   # checks the files and writes pop.json and classic.json
npm run test:topics        # the same checks, plus hundreds of simulated games in both modes
npm run test:modes         # plays them in a browser with a phone (needs peer, see below)
```

## Football questions

`public/questions/nfl.json` holds about 6,800 NFL questions in about 40 columns, written as
Jeopardy-style clues, generated from [nflverse](https://github.com/nflverse) data (CC BY 4.0).
Rebuild it with:

```sh
npm run questions                 # downloads the data it needs
npm run questions -- --offline    # reuses what .cache/nflverse already holds
npm run questions -- --history    # also rebuilds scripts/data/history.json (see below)
```

- **Cheap tiles are easy.** Each player and coach gets a fame score (career value, Pro Bowls,
  starts, seasons coached), a clue about a star ranks easier than one about a role player, and
  each column is graded on a curve: its easiest fifth are the $200 tiles, its hardest fifth the $1,000 tiles.
- **Mixed wording.** A clue picks one of a few phrasings from its id, so a column doesn't read like
  a form letter, and the same clue reads the same on every rebuild.
- **Big plays from history.** `scripts/data/history.json` holds each finished season's longest
  touchdowns and returns, Hail Marys, last-second winners and biggest comebacks, boiled down from
  play-by-play (Highlight Reel, Comeback Kings). Finished seasons never change, so the weekly
  build only reads play-by-play for a season the file doesn't have yet.
- **Fantasy.** Fantasy Studs comes from each season's fantasy points. This Week in the NFL
  includes a few of the week's most-added players from Sleeper's public trending list; if Sleeper
  can't be reached they are left out until the next build.
- **Show Me the Money** uses nflverse's contract history (from Over the Cap).
- **Hand-written columns.** Legends & Lore and Greatest Hits live in `scripts/data/legends.json`
  (clue, answer, wrong answers, level 1 to 5). The builder folds them in with the levels as written.
  Add a clue there and it goes live with the next build.

**Your own column.** On the start screen, **Add your own column from a Google Sheet** takes a sheet
link and a title. The sheet's first row needs **Clue** and **Answer**; **Wrong 1, Wrong 2, ...** and
**Level** (1 to 5) are optional, and without levels the top rows are the cheap tiles. Share it as
"Anyone with the link can view". The column is on every Round 1 board on that device, it's read
again each time the game opens, and episode codes leave it out (`npm run test:custom`).

The **Refresh NFL questions** GitHub Action does this every Tuesday, which keeps the
"this week" and "this season" categories current. Each board has one current
column: **This Week in the NFL** in Round 1 and the **season so far** in Round 2. A group that has
seen too much of one to fill it with new clues gets another column there until the next refresh.

**Question freshness.** Every device remembers each question it was shown and the day it was
shown (utils/questionHistory.ts). When a phone joins, it hands its history to the host and gets
the group's history back, so whichever device hosts next knows what the group has seen.
Questions the group saw in the last 90 days are held back; when a category runs low, the ones
seen longest ago come back first, so boards always fill. Tiles nobody opened don't count.
Episode codes ignore history so every listener gets the same boards.

**Variety from game to game** (`npm run test:variety`):
- People wait too. Whoever a shown clue was about is held back for 3 weeks, while a clue about
  someone else fits, so the same star doesn't come up every game.
- The columns of the last two games go to the back of the line (on the device that hosted them),
  and columns with more unseen clues left come up more often.
- `npx tsx tests/variety-sim.ts` plays 100 games of one group and checks the numbers.
- Columns follow the calendar. In its window a column is dealt first, up to two a board: Turkey
  Day in Thanksgiving week, playoff and Super Bowl columns in January and early February, the
  combine in late February, contracts and trades in free agency, draft columns in late April,
  Fantasy Studs before the season. The list is `IN_SEASON` in triviaEngine.ts.
`npm run test:history` checks the rules and `npm run test:group-history` checks the phone hand-off
in a browser (it needs `npm i --no-save peer@1`).
`npm run simulate` plays 40 simulated games and reports how often questions repeat.

## Playing on several phones

The first phone opens the game and taps **Invite Phones**. Friends scan the QR
code or open the join link. The second phone to join is P2 and the third is P3.
If only one friend joins, Stats Riley (AI) plays the third seat. Phones connect
directly over WebRTC, using the free public PeerJS signaling server.

**The room locks when the game starts.** A phone that was in the game walks straight back
into its seat. Any other phone that scans in sees "Asking the host", and the host gets a
**Let in / Turn away** prompt.

**The host can reload.** The host device saves the game between clues (utils/savedGame.ts).
After a reload, or a quit to the main menu, the start screen offers **Resume game**: same room
code, same seats, same scores. Phones find the reopened room by themselves. A clue that was
open goes back on the board, and a Final starts over at the wagers.

To test multiplayer offline, run your own signaling server and point the game at it:

```sh
npx peerjs --port 9000
VITE_PEER_HOST=localhost VITE_PEER_PORT=9000 VITE_PEER_SECURE=false npm run dev
```

## Installing it as an app

The start screen has an **Install as an app** link at the bottom. On Android it opens the browser's
install prompt (or the menu steps, if the browser isn't ready to offer it yet); on iPhone it shows the
Share > Add to Home Screen steps. The installed game has its own icon and opens without the browser
bar. Friends can still join by QR code without installing, and their phones download nothing extra.

An installed copy never gets stuck on an old game:

- `public/sw.js` asks the site for the page and the questions every time it opens. It only uses its
  saved copy when the site can't be reached or answers with an error.
- An app left open for days would still hold last week's questions, so the start screen and the
  results show **New questions are ready. Tap to update** (`ui/UpdateReady.tsx`). It never shows during
  a game and nothing reloads by itself.
- Each release's files are saved together (`build-files.json`, written by `vite.config.ts`), so a game
  under way isn't broken by a new release.

The worker only runs in the published build, not in `npm run dev`. `npm run test:install` checks all of
this against a real build.

## Streaming or recording

Open **Invite Phones** on the host and copy the **Stream Screen** link (it ends in
`role=screen`). Open it on a laptop or TV and click once to turn on its sound. It shows the
board, each clue, who buzzed, the Final Showdown and the results in big type, with the join
QR code, and it doesn't take a player seat. Everyone keeps playing on their phones.

**Read Clues Aloud** (on the start screen and in the menu) has the browser's voice read each
clue, and the buzzers open once it has been read. The answer is read when it's shown. The
stream screen does the reading when one is connected, otherwise the host device does.

Each seat has its own buzz-in sound so listeners can tell who buzzed: P1 rings a bell, P2
honks a horn, P3 (or Stats Riley) chirps and Coach Dave blows a whistle.

After the game, **Share Recap Card** makes a 1080 x 1350 image with the final standings and
best moments, for social posts. Phones open the share sheet; computers download it.
**Show Notes** (also on the results) copies and downloads a Markdown file with every clue that
was played, who got it and who missed it, the final scores, the **Stumper of the game** (the
priciest clue nobody got) and the **Stumper of the week** (the priciest one this device has seen
go unanswered in the last 7 days), ready to paste into podcast notes.

**Scoreboard strip:** Invite Phones also has a **Scoreboard Strip** link (`&view=strip`). It is a
thin bar with each player's name and score and the current clue, on a see-through background, to
lay over a video call or camera shot in OBS. It makes no sound and isn't counted as a stream screen.

**Reactions:** players can tap 👏 🔥 😂 😱 🏈 on their phones between buzzes. The emoji floats up over
their podium on the stream screen and the strip (one every second or so per player).

**Pre-show check** (on the start screen) checks the things that go wrong on air: whether the
questions are loaded and fresh, each phone's ping, whether a stream screen is connected, and buttons
to test the read-aloud voice and the buzzer sounds.

**Daily Drive** (on the start screen) is five solo questions a day, one per level, the same for
everyone that day. The result shows a streak and a Share button with green and red squares and no
answers, plus a link (`?daily=1&mode=nfl`) that opens that day's drive.

## Game show touches

- **Category reveal:** with Read Clues Aloud on, each round opens by revealing its columns one at a
  time while the voice reads them, so listeners know the board. The host can tap Skip.
- **Fair buzzer:** buzzing before the light locks you out for a quarter second, as on TV. Phones
  are timed from the moment they showed the light, so the host's own player gets no network head start.
- **Hot streaks:** three right answers in a row put a flame on that player's podium, and the voice
  calls it out.
- **AI opponents** miss more on harder clues. Coach Dave is best on coaches and big games, Stats Riley
  on stats and players.
- **Final reveal:** answers and wagers are revealed one player at a time, lowest score first.
- **Season standings:** every finished game adds to a running table on the host device (wins, games,
  total money, best score, Finals right). It shows on the leaderboard, the results and the stream
  screen. **Start new season** on the leaderboard clears it.

## Extras

- **Category Draft** (start screen, off by default). Each round deals 3 extra columns (2 in a short
  game) and the players take turns striking one, lowest score first, on their own phones. AI players
  strike after a moment, and a person who takes longer than 20 seconds gets one struck for them. Not
  used with an episode code. Daily Doubles are hidden once the draft is over.
- **Pick'em carryover.** On the results screen, **Pick'em for next week** shows three of the coming
  week's games (the night games first). Everyone picks winners on their phone. The next game on that
  host device starts each player with $500 per right pick, once the Tuesday refresh has the results.
  Picks are matched by player name and kept for three weeks.

## Final Showdown

Like on TV, only players with money in the bank play the Final Showdown. Anyone at $0 or below sits
it out and keeps their score, and if nobody has money the scores stand.

## Answering by voice

When it's your turn to answer, tap **🎙️ SAY IT** and say your answer. On multiple
choice, the game picks the option you named (a last name or team nickname is enough).
If it isn't sure, it shows what it heard and you tap instead. In expert mode and the
Final Showdown it fills in the answer box for you to check. Voice uses the browser's
speech recognition, which works in Chrome (Android, desktop) and Safari (iPhone).
The button hides itself on browsers without it. `npm run test:voice` checks the matching.

For a voice-only game, pick **Mic Only** as the answer format. No options are shown:
the mic starts listening as soon as you buzz in, and whatever you say is checked like
a typed answer (nicknames and small mistakes are fine). If nothing is heard, tap the
mic to try again before the 10-second timer runs out.

## Publishing

The **Publish game** GitHub Action builds the game and puts it on GitHub Pages on
every push to `main` and after each weekly question refresh. One-time setup: in the
repo's **Settings → Pages**, set **Source** to **GitHub Actions**.

## Settings

`game-config.json` holds the tuned settings: the question timer, the buzzer delay,
the AI reflex speed and how close a typed answer must be.
