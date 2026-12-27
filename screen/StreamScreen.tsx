// The stream screen: a big-screen view of the game for a laptop or TV on the stream or recording.
// It only watches. The host device runs the game and everyone plays from their phones.
import {useEffect, useState} from 'react';
import CategoryDraft from '../ui/CategoryDraft';
import {PickemCard, PickemPayoutBanner} from '../ui/Pickem';
import {Trophy, Zap, Clock, Flame, Star, Lock, Volume2, VolumeX, Music, Megaphone, Tv, Share2} from 'lucide-react';
import BackgroundMusic from '../utils/BackgroundMusic';
import TimeLeft from '../utils/TimeLeft';
import {gameAudio} from '../utils/helper';
import {unlockSpeech, isSpeechSupported} from '../utils/speech';
import {QRCodeView, SeasonTable} from '../ui/shared';
import type {ContestantId} from '../game/types';
import {isOnFire, shownClueText, currentWorth, hintCount} from '../game/rules';
import {isSameChoice} from '../triviaData';
import {useGame} from '../game/GameContext';
import {TOPICS} from '../game/topics';
import ReactionFloat from '../ui/ReactionFloat';
import {AnimatedMoney, AnswerReveal, Confetti, ScoreFx, Splash, TalkBubble, TimerBar, seatColors, useSplash} from '../ui/fx';
import HalftimeCard from '../ui/Halftime';
import {teamByCode} from '../game/teams';
import type React from 'react';

const money = (n: number) => `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString()}`;

/**
 * `&bg=green` puts the game on a chroma-key green for StreamYard, Zoom or a camera app to key
 * out, and `&bg=transparent` leaves it see-through for an OBS browser source.
 */
export type StreamBackdrop = 'normal' | 'green' | 'transparent';
export const CHROMA_GREEN = '#00b140';
function streamBackdrop(): StreamBackdrop {
  if (typeof window === 'undefined') return 'normal';
  const bg = (
    new URLSearchParams(window.location.search).get('bg') ||
    new URLSearchParams(window.location.hash.replace(/^#/, '')).get('bg') ||
    ''
  ).toLowerCase();
  return bg === 'green' ? 'green' : bg === 'transparent' || bg === 'none' ? 'transparent' : 'normal';
}

/** `&view=strip`: only a scoreboard strip along the bottom, to lay over a camera shot. */
const stripView = () =>
  typeof window !== 'undefined' &&
  (new URLSearchParams(window.location.search).get('view') || new URLSearchParams(window.location.hash.replace(/^#/, '')).get('view')) === 'strip';

export default function StreamScreen() {
  return stripView() ? <ScoreStrip /> : <FullStreamScreen />;
}

/**
 * The scoreboard strip: names, scores, who buzzed and who has the board, plus the round and the
 * clue in play, in one bar along the bottom. Use it as an OBS browser source over the camera
 * (`&bg=transparent`) or key it out (`&bg=green`). It makes no sound.
 */
function ScoreStrip() {
  const {topic, gameState, currentRound, contestants, activeClue, activeSelector, activeContestantsList, reactions, roomCode} = useGame();
  const [backdrop] = useState(streamBackdrop);
  const keyColor = backdrop === 'green' ? CHROMA_GREEN : backdrop === 'transparent' ? 'transparent' : '#020617';
  useEffect(() => {
    document.documentElement.style.background = keyColor;
    document.body.style.background = keyColor;
  }, [keyColor]);
  const playing = gameState.status === 'PLAYING';
  const over = gameState.status === 'VICTORY' || gameState.status === 'GAME_OVER';
  const round = !playing && !over ? TOPICS[topic].title : over ? 'Final scores' : currentRound === 'ROUND_1' ? 'Round 1' : currentRound === 'CHAMPIONSHIP' ? 'Round 2' : 'Final Showdown';
  const leader = Math.max(...activeContestantsList.map((id) => contestants[id].score));
  return (
    <div className="fixed inset-0 flex flex-col justify-end text-white font-sans select-none" style={{background: keyColor}} data-view="strip">
      <div className="relative flex items-stretch bg-slate-950/95 border-t-4 border-amber-500 h-[clamp(64px,14vh,120px)]">
        <div className="shrink-0 flex flex-col justify-center px-[2vw] bg-gradient-to-br from-amber-400 to-amber-600 text-slate-950 min-w-[16vw]">
          <div className="text-[clamp(0.8rem,2.4vh,1.4rem)] font-black uppercase leading-tight">{round}</div>
          <div className="text-[clamp(0.6rem,1.6vh,1rem)] font-bold uppercase leading-tight truncate max-w-[22vw]">
            {playing && activeClue ? `${activeClue.clue.category} · $${(activeClue.clue.value || 0).toLocaleString()}` : roomCode ? `Room ${roomCode}` : 'Sports Arena'}
          </div>
        </div>
        {activeContestantsList.map((id) => {
          const c = contestants[id];
          const buzzed = activeClue?.buzzedContestantId === id && !(activeClue.isBonusWager && !activeClue.bonusWagerLocked);
          const control = playing && activeSelector === id && !activeClue && currentRound !== 'FINAL_SHOWDOWN';
          return (
            <div
              key={id}
              data-seat={id}
              className={`relative flex-1 min-w-0 flex items-center justify-between gap-2 px-[1.5vw] border-l border-slate-800 ${
                buzzed ? 'bg-amber-500/30' : c.reaction === 'correct' ? 'bg-emerald-900/60' : c.reaction === 'wrong' ? 'bg-rose-900/60' : ''
              }`}>
              <ReactionFloat reactions={reactions} seat={id} size="clamp(1.5rem,5vh,3rem)" />
              <div className="min-w-0 flex items-center gap-1.5 text-[clamp(0.9rem,3vh,1.8rem)] font-black uppercase">
                {control && <Star className="w-[1em] h-[1em] fill-amber-400 text-amber-400 shrink-0" />}
                {over && c.score === leader && <Trophy className="w-[1em] h-[1em] text-amber-400 shrink-0" />}
                <span className="truncate">{c.name}</span>
                {isOnFire(c) && <Flame className="w-[1em] h-[1em] fill-orange-500 text-orange-400 shrink-0" />}
              </div>
              <div className={`shrink-0 font-mono font-black text-[clamp(1.1rem,4vh,2.4rem)] ${c.score >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>{money(c.score)}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function FullStreamScreen() {
  const game = useGame();
  const {
    topic,
    roomCode,
    p2pStatus,
    p2pDetail,
    gameState,
    currentRound,
    round1Board,
    round2Board,
    answeredClueIds,
    boardColsClass,
    boardRowIndexes,
    activeSelector,
    aiPickingTile,
    aiThinkingStatus,
    contestants,
    activeClue,
    activeContestantsList,
    shareableJoinUrl,
    sfxMuted,
    setSfxMuted,
    musicMuted,
    setMusicMuted,
    activeBgmUrl,
    readAloud,
    toastMessage,
    categoryIntro,
    draft,
    pickem,
    pickemResult,
    talk,
    halftime,
  } = game;
  const splash = useSplash(activeClue, true);
  // Browsers keep a page silent until someone taps it, so the screen starts with one tap.
  const [started, setStarted] = useState(false);
  const board = currentRound === 'ROUND_1' ? round1Board : round2Board;
  const playing = gameState.status === 'PLAYING';
  const over = gameState.status === 'VICTORY' || gameState.status === 'GAME_OVER';
  const round = currentRound === 'ROUND_1' ? 'Round 1' : currentRound === 'CHAMPIONSHIP' ? 'Round 2' : 'Final Showdown';
  const subtitle = !playing && !over ? TOPICS[topic].title : topic === 'NFL' ? round : `${TOPICS[topic].label} · ${round}`;
  const [backdrop] = useState(streamBackdrop);
  const keyed = backdrop !== 'normal';
  const keyColor = backdrop === 'green' ? CHROMA_GREEN : 'transparent';

  // The page behind the game has to match, or it shows at the edges.
  useEffect(() => {
    if (!keyed) return;
    document.documentElement.style.background = keyColor;
    document.body.style.background = keyColor;
  }, [keyed, keyColor]);

  return (
    <div
      className={`fixed inset-0 overflow-hidden flex flex-col text-white font-sans select-none ${keyed ? '' : 'bg-slate-950'}`}
      style={keyed ? {background: keyColor} : undefined}
      data-backdrop={backdrop}>
      <BackgroundMusic url={activeBgmUrl} isPlaying={started && playing && !musicMuted} isMuted={musicMuted} />
      {!keyed && <div className="absolute inset-0 z-0 bg-gradient-to-b from-blue-950 via-slate-950 to-slate-950 pointer-events-none" />}

      {!started && (
        <button
          onClick={() => {
            gameAudio.resume();
            unlockSpeech();
            setStarted(true);
          }}
          className="absolute inset-0 z-[90] bg-slate-950/95 flex flex-col items-center justify-center gap-4 text-center p-6">
          <Tv className="w-20 h-20 text-amber-400" />
          <div className="text-4xl lg:text-6xl font-black text-amber-400 uppercase tracking-wider">Stream Screen</div>
          <div className="text-lg lg:text-2xl text-slate-300 max-w-2xl">
            Click anywhere to start. That turns on the sound for buzzers{isSpeechSupported ? ' and read-aloud clues' : ''}.
          </div>
        </button>
      )}

      {toastMessage && (
        <div className="fixed top-24 left-1/2 -translate-x-1/2 z-[80] px-6 py-3 bg-amber-500 text-slate-950 font-black rounded-full shadow-2xl border-2 border-white text-xl">
          {toastMessage}
        </div>
      )}

      {/* Header: title, round, sound controls and the join code */}
      <header
        className={`relative z-10 shrink-0 flex items-center justify-between gap-4 px-6 py-3 border-b-2 border-amber-500/60 ${
          keyed ? 'bg-slate-900' : 'bg-slate-900/90'
        }`}>
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-amber-400 to-amber-600 flex items-center justify-center">
            <Trophy className="w-7 h-7 text-slate-950" />
          </div>
          <div>
            <div className="text-2xl lg:text-3xl font-black text-amber-400 tracking-wider uppercase">Sports Arena Showdown</div>
            <div className="text-sm lg:text-base text-blue-200 font-bold uppercase">
              {subtitle}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={() => setSfxMuted(gameAudio.toggleMute())}
            className="p-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200"
            title={sfxMuted ? 'Turn sounds on' : 'Turn sounds off'}>
            {sfxMuted ? <VolumeX className="w-6 h-6 text-rose-400" /> : <Volume2 className="w-6 h-6 text-emerald-400" />}
          </button>
          <button
            onClick={() => setMusicMuted((m) => !m)}
            className="p-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200"
            title={musicMuted ? 'Turn music on' : 'Turn music off'}>
            <Music className={`w-6 h-6 ${musicMuted ? 'text-rose-400' : 'text-emerald-400'}`} />
          </button>
          {readAloud && (
            <span className="flex items-center gap-1.5 text-sm font-bold text-emerald-300 bg-emerald-950/70 border border-emerald-700 rounded-lg px-2.5 py-2">
              <Megaphone className="w-5 h-5" /> Reading clues aloud
            </span>
          )}
          {(playing || over) && (
            <div className="flex items-center gap-3 bg-slate-950/80 border border-slate-700 rounded-xl pl-3 pr-1 py-1">
              <div className="text-right">
                <div className="text-xs text-slate-400 font-bold uppercase">Join</div>
                <div className="text-lg font-black font-mono text-white">{roomCode}</div>
              </div>
              <QRCodeView value={shareableJoinUrl} size={64} />
            </div>
          )}
        </div>
      </header>

      {/* Everything in here sizes to the space left between the header and the podiums, so on a short
          laptop screen the board shrinks instead of running under the scoreboard. */}
      <main className="relative z-10 flex-1 min-h-0 overflow-hidden flex items-center justify-center p-[clamp(0.5rem,1.5vh,1.5rem)]">
        {!playing && !over && <Lobby />}
        {playing && draft && !activeClue && (
          <CategoryDraft draft={draft} board={board} contestants={contestants} mine={false} onStrike={() => {}} big />
        )}
        {playing && !draft && currentRound !== 'FINAL_SHOWDOWN' && (
          <div className="w-full h-full max-w-[1600px] flex flex-col gap-2">
            <div className="shrink-0 flex items-center justify-between text-[clamp(0.9rem,2.4vh,1.25rem)] font-bold px-1">
              <span className="flex items-center gap-2 text-amber-300">
                <Star className="w-6 h-6 fill-amber-400 text-amber-400" />
                Board control: <span className="text-white uppercase">{contestants[activeSelector]?.name}</span>
              </span>
              {aiThinkingStatus && <span className="text-amber-400 animate-pulse">{aiThinkingStatus}</span>}
            </div>
            <div className="turf-field flex-1 min-h-0 flex flex-col gap-2 rounded-2xl border-4 border-white/20 p-2 shadow-[inset_0_0_60px_rgba(0,0,0,0.55)]">
            <div className={`shrink-0 grid ${boardColsClass} gap-2`}>
              {board.map((cat, catIdx) => {
                // The category reveal shows the columns one at a time, the newest one lit up.
                const hidden = Boolean(categoryIntro && catIdx >= categoryIntro.shown);
                const newest = Boolean(categoryIntro && catIdx === categoryIntro.shown - 1);
                return (
                  <div
                    key={cat.title}
                    style={{'--d': `${catIdx * 70}ms`} as React.CSSProperties}
                    className={`anim-tile-in endzone min-h-[clamp(44px,11vh,90px)] bg-gradient-to-b from-blue-800 to-blue-950 border-2 rounded-lg p-1.5 flex flex-col items-center justify-center text-center transition-all duration-500 ${
                      newest ? 'border-amber-300 ring-4 ring-amber-300/60 scale-105' : 'border-blue-500'
                    }`}>
                    <span className={`text-[clamp(0.75rem,min(1.5vw,2.6vh),1.8rem)] font-black text-amber-300 uppercase leading-tight transition-opacity duration-500 ${hidden ? 'opacity-0' : 'opacity-100'}`}>
                      {cat.title}
                    </span>
                    {newest && cat.description && (
                      <span className="text-[clamp(0.6rem,min(1vw,1.8vh),1rem)] text-slate-200 leading-tight mt-1">{cat.description}</span>
                    )}
                  </div>
                );
              })}
            </div>
            <div
              className={`grid ${boardColsClass} gap-2 flex-1 min-h-0`}
              style={{gridTemplateRows: `repeat(${boardRowIndexes.length || 1}, minmax(0, 1fr))`}}>
              {boardRowIndexes.map((rowIdx) =>
                board.map((cat, catIdx) => {
                  const clue = cat.clues[rowIdx];
                  if (!clue) return null;
                  const answered = answeredClueIds.has(clue.id);
                  const picking = aiPickingTile?.catIdx === catIdx && aiPickingTile?.clueIdx === rowIdx;
                  return (
                    <div
                      key={clue.id}
                      style={{'--d': `${300 + (rowIdx + catIdx) * 45}ms`} as React.CSSProperties}
                      className={`anim-tile-in min-h-0 rounded-lg border-2 flex items-center justify-center font-black text-[clamp(1rem,min(3.2vw,6vh),4rem)] ${
                        answered
                          ? 'bg-black/25 border-white/10 text-transparent'
                          : picking
                          ? 'bg-amber-400 border-white text-slate-950 animate-pulse'
                          : 'bg-gradient-to-b from-blue-900 to-blue-950 border-blue-700 text-amber-400'
                      }`}>
                      ${clue.value}
                    </div>
                  );
                })
              )}
            </div>
            </div>
          </div>
        )}
        {playing && currentRound === 'FINAL_SHOWDOWN' && <FinalPanel />}
        {over && !pickem && <Results />}
        {over && pickem && (
          <div className="w-full max-w-xl">
            <PickemCard pickem={pickem} seat={null} contestants={contestants} lineup={activeContestantsList} onPick={() => {}} onLock={() => {}} />
          </div>
        )}
        <PickemPayoutBanner result={pickemResult} />
        {playing && activeClue && <ClueOverlay />}
        {playing && <HalftimeCard halftime={halftime} contestants={contestants} big />}
      </main>
      <Splash kind={splash} big />
      {over && <Confetti />}
      <div className="fixed top-28 left-1/2 -translate-x-1/2 z-[90] scale-150 origin-top">
        <TalkBubble talk={talk} />
      </div>

      {/* Podiums (the results list the scores themselves) */}
      {!over && (
      <footer className="relative z-10 shrink-0 flex items-end justify-center gap-4 lg:gap-8 px-6 pb-[clamp(0.25rem,1.5vh,1rem)]">
        {activeContestantsList.map((id) => (
          <Podium key={id} id={id} />
        ))}
      </footer>
      )}

      {(p2pStatus === 'error' || (p2pStatus !== 'connected' && !playing && !over)) && (
        <div className="absolute bottom-28 left-1/2 -translate-x-1/2 z-20 text-center text-base text-slate-300 bg-slate-900/90 border border-slate-700 rounded-xl px-4 py-2">
          {p2pDetail || 'Connecting to the host...'}
          {p2pStatus === 'error' && (
            <button onClick={() => window.location.reload()} className="ml-3 px-3 py-1 rounded-lg bg-amber-500 text-slate-950 font-black">
              Try again
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function Lobby() {
  const {shareableJoinUrl, roomCode, contestants, activeContestantsList, p2pStatus} = useGame();
  return (
    <div className="flex flex-col lg:flex-row items-center gap-10 lg:gap-16">
      <div className="flex flex-col items-center gap-3">
        <QRCodeView value={shareableJoinUrl} size={320} />
        <div className="text-xl text-slate-300">
          Room code <span className="font-mono font-black text-white text-2xl">{roomCode}</span>
        </div>
      </div>
      <div className="max-w-xl text-center lg:text-left flex flex-col gap-4">
        <div className="text-5xl lg:text-6xl font-black text-amber-400 uppercase leading-tight">Scan to play</div>
        <div className="text-xl lg:text-2xl text-slate-300">
          Point your phone camera at the code to join. Up to 3 players, each on their own phone.
        </div>
        {p2pStatus === 'connected' && (
          <div className="flex flex-col gap-2">
            {activeContestantsList.map((id) => (
              <div key={id} className="text-2xl font-black text-white bg-slate-900/80 border border-blue-800 rounded-xl px-4 py-2">
                {contestants[id].name}
              </div>
            ))}
          </div>
        )}
        <div className="text-lg text-emerald-300 font-bold animate-pulse">
          Waiting for the host to start the game...
        </div>
        <div className="text-base text-slate-400">
          The Start button is on the host device: the one that opened the game link first, not a phone that scanned this code.
          This screen only watches.
        </div>
      </div>
    </div>
  );
}

function ClueOverlay() {
  const {activeClue, contestants} = useGame();
  if (!activeClue) return null;
  const {clue, phase} = activeClue;
  const hidden = activeClue.isBonusWager && !activeClue.bonusWagerLocked;
  const picker = contestants[activeClue.bonusSelectingPlayerId];
  const buzzed = activeClue.buzzedContestantId ? contestants[activeClue.buzzedContestantId] : null;
  const revealed = phase === 'REVEALED';

  return (
    <div className="absolute inset-0 z-30 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-[clamp(0.5rem,2vh,1.5rem)]">
      <div key={clue.id} className="anim-clue-in w-full max-w-[1400px] max-h-full overflow-y-auto bg-gradient-to-b from-blue-900 to-blue-950 border-4 border-amber-400 rounded-3xl px-[clamp(1rem,3vw,2.5rem)] py-[clamp(0.75rem,3vh,2.5rem)] flex flex-col gap-[clamp(0.5rem,2.5vh,1.5rem)] shadow-2xl">
        <div className="flex items-center justify-between gap-4 text-[clamp(1rem,3.6vh,1.875rem)] font-black uppercase">
          <span className="text-amber-300">{clue.category}</span>
          <span className="text-amber-400">
            {activeClue.isBonusWager ? `Daily Double · ${money(activeClue.bonusWagerInput)}` : money(currentWorth(activeClue))}
          </span>
        </div>

        {hidden ? (
          <div className="flex flex-col items-center gap-4 py-10 text-center">
            <Lock className="w-16 h-16 text-amber-400 animate-pulse" />
            <div className="text-5xl lg:text-7xl font-black text-amber-400 uppercase">Daily Double!</div>
            <div className="text-2xl lg:text-3xl text-slate-200">{picker?.name} is placing a wager...</div>
          </div>
        ) : (
          <div className="text-[clamp(1.2rem,min(3.4vw,6vh),4.2rem)] font-bold leading-snug text-center text-white">
            {hintCount(activeClue) > 0 && activeClue.phase !== 'REVEALED' && (
              <div className="text-[0.5em] font-black text-amber-400 uppercase tracking-widest mb-2">
                Who Am I? Hint {activeClue.hintsShown ?? 1} of {hintCount(activeClue)}
              </div>
            )}
            {shownClueText(activeClue)}
          </div>
        )}

        {!hidden && activeClue.options.length > 0 && (
          <div className={`grid gap-3 ${activeClue.options.length > 4 ? 'grid-cols-4' : 'grid-cols-2'}`}>
            {activeClue.options.map((opt, i) => {
              const right = revealed && isSameChoice(opt, clue.correctAnswer);
              const picked = opt === activeClue.selectedOption;
              return (
                <div
                  key={opt}
                  className={`rounded-xl border-2 px-4 py-[clamp(0.25rem,1.2vh,0.75rem)] text-[clamp(1rem,3vh,1.5rem)] font-bold flex items-center gap-3 ${
                    right
                      ? 'bg-emerald-500 border-white text-slate-950'
                      : picked
                      ? 'bg-rose-600 border-white text-white'
                      : 'bg-blue-950/80 border-blue-600 text-slate-100'
                  }`}>
                  <span className="w-[1.6em] h-[1.6em] rounded-lg border-2 border-amber-400 flex items-center justify-center font-black shrink-0">
                    {String.fromCharCode(65 + i)}
                  </span>
                  {opt}
                </div>
              );
            })}
          </div>
        )}

        <div className="flex items-center justify-center gap-4 text-[clamp(1.1rem,4.4vh,2.25rem)] font-black text-center">
          {revealed ? (
            <span className="text-emerald-300">Answer: {clue.correctAnswer}</span>
          ) : phase === 'READING' ? (
            <span className="text-slate-300 flex items-center gap-3">
              <Clock className="w-9 h-9" /> Buzzers open in <TimeLeft c={activeClue} />
            </span>
          ) : phase === 'BUZZER_OPEN' ? (
            <span className="text-amber-300 flex items-center gap-3 animate-pulse">
              <Zap className="w-10 h-10 fill-amber-300" /> BUZZ IN NOW! <TimeLeft c={activeClue} format="seconds" />
            </span>
          ) : buzzed && !hidden ? (
            <span className="text-amber-300">
              {buzzed.name} {activeClue.isBonusWager ? 'is answering' : 'buzzed in'}! <TimeLeft c={activeClue} format="seconds" />
            </span>
          ) : null}
        </div>
        {!revealed && !hidden && <TimerBar c={activeClue} dangerMs={phase === 'READING' ? 0 : 3000} className="h-4" />}
        {revealed && activeClue.options.length === 0 && <AnswerReveal clue={activeClue} showChoices={false} big />}
        {revealed && <div className="text-xl lg:text-2xl text-center text-slate-300">{activeClue.feedbackText}</div>}
      </div>
    </div>
  );
}

function FinalPanel() {
  const {finalClue, finalShowdownPhase, finalTimer, finalOptions, finalLocks, contestants, activeContestantsList, player3Human, finalReveal, finalShownFor} = useGame();
  return (
    <div className="w-full max-w-[1400px] max-h-full overflow-y-auto bg-slate-900/95 border-4 border-amber-500 rounded-3xl p-6 lg:p-10 flex flex-col items-center gap-6 text-center">
      <div className="flex items-center gap-3 text-4xl lg:text-6xl font-black text-amber-400 uppercase tracking-widest">
        <Flame className="w-12 h-12 animate-pulse" /> The Final Showdown
      </div>
      {/* The wager clock: when it runs out, the wagers lock as entered. */}
      {finalShowdownPhase === 'WAGER' && (
        <div className="text-3xl lg:text-4xl font-black text-amber-300 flex items-center gap-3">
          <Clock className="w-9 h-9" /> <span data-final-clock><TimeLeft c={finalTimer} format="clock" /></span>
        </div>
      )}
      <div className="text-2xl lg:text-3xl font-bold text-blue-200">
        Category: <span className="text-white">{finalClue?.category}</span>
      </div>

      {finalShowdownPhase === 'CLUE' && (
        <>
          <div className="text-[clamp(1.8rem,3.2vw,4rem)] font-bold leading-snug text-white">{finalClue?.clue}</div>
          {finalOptions.length > 0 && (
            <div className={`w-full grid gap-3 ${finalOptions.length > 4 ? 'grid-cols-4' : 'grid-cols-2'}`}>
              {finalOptions.map((opt, i) => (
                <div key={opt} className="rounded-xl border-2 border-blue-600 bg-blue-950/80 px-4 py-3 text-xl lg:text-2xl font-bold text-left">
                  {String.fromCharCode(65 + i)}. {opt}
                </div>
              ))}
            </div>
          )}
          <div className="text-4xl font-black text-rose-400 flex items-center gap-3">
            <Clock className="w-10 h-10" /> <TimeLeft c={finalTimer} format="clock" />
          </div>
        </>
      )}

      {finalShowdownPhase !== 'RESULTS' && (
        <div className="flex flex-wrap justify-center gap-4">
          {activeContestantsList.map((id) => {
            const c = contestants[id];
            const locked = finalShowdownPhase === 'WAGER' ? finalLocks.wager[id] : finalLocks.answer[id];
            const ai = id === 'coach' || (id === 'analyst' && !player3Human);
            return (
              <div key={id} className="text-xl lg:text-2xl font-bold bg-slate-950/80 border border-slate-700 rounded-xl px-5 py-3">
                <span className="text-white">{c.name}</span>{' '}
                <span className={c.sitsOutFinal ? 'text-slate-400' : locked || ai ? 'text-emerald-400' : 'text-amber-300 animate-pulse'}>
                  {c.sitsOutFinal
                    ? 'sits out'
                    : ai
                    ? 'ready'
                    : locked
                    ? finalShowdownPhase === 'WAGER'
                      ? '✓ wager in'
                      : '✓ answer in'
                    : finalShowdownPhase === 'WAGER'
                    ? 'wagering...'
                    : 'thinking...'}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {finalShowdownPhase === 'RESULTS' && (
        <>
          <div className="text-3xl lg:text-4xl font-black text-emerald-300">
            {finalReveal ? <span className="text-amber-300 animate-pulse">Revealing the answers...</span> : <>Answer: {finalClue?.correctAnswer}</>}
          </div>
          <div className="w-full grid grid-cols-3 gap-4">
            {activeContestantsList.map((id) => {
              const c = contestants[id];
              if (!finalShownFor(id)) {
                return (
                  <div key={id} className="rounded-2xl border-2 p-5 bg-blue-950/80 border-blue-500 text-blue-100">
                    <div className="text-xl font-black uppercase">{c.name}</div>
                    <div className="text-5xl font-black my-2">?</div>
                  </div>
                );
              }
              return (
                <div
                  key={id}
                  className={`rounded-2xl border-2 p-5 ${
                    c.sitsOutFinal
                      ? 'bg-slate-950/80 border-slate-700 text-slate-400'
                      : c.finalCorrect
                      ? 'bg-emerald-950/80 border-emerald-400 text-emerald-200'
                      : 'bg-rose-950/80 border-rose-500 text-rose-200'
                  }`}>
                  <div className="text-xl font-black uppercase">{c.name}</div>
                  <div className="text-2xl font-bold my-2">{c.sitsOutFinal ? 'Sat out' : `"${c.finalAnswer}"`}</div>
                  <div className="text-3xl font-black">
                    {c.sitsOutFinal ? '$0' : `${c.finalCorrect ? '+' : '-'}${money(c.wager)}`}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

function Results() {
  const {contestants, activeContestantsList, recapMomentsList, recapAwardsList, shareRecap, seasonRows} = useGame();
  const standings = activeContestantsList.map((id) => contestants[id]).sort((a, b) => b.score - a.score);
  const winners = standings.filter((c) => c.score === standings[0]?.score);
  return (
    <div className="w-full max-w-[1100px] max-h-full overflow-y-auto bg-slate-900/95 border-4 border-amber-400 rounded-3xl p-6 lg:p-10 flex flex-col items-center gap-6 text-center">
      <Trophy className="anim-trophy-drop w-20 h-20 text-amber-400" />
      <div className="anim-pop text-5xl lg:text-7xl font-black text-amber-400 uppercase">
        {winners.length > 1 ? `${winners.map((c) => c.name).join(' & ')} tie!` : `${winners[0]?.name} wins!`}
      </div>
      <div className="w-full flex flex-col gap-3">
        {standings.map((c, i) => (
          <div key={c.id} className="flex items-center justify-between text-3xl font-black bg-slate-950/80 border border-blue-800 rounded-2xl px-6 py-3">
            <span>
              <span className="text-amber-400">#{i + 1}</span> {c.name}
            </span>
            <span className={c.score >= 0 ? 'text-emerald-400' : 'text-rose-400'}>{money(c.score)}</span>
          </div>
        ))}
      </div>
      {recapAwardsList.length > 0 && (
        <div className="w-full grid grid-cols-2 lg:grid-cols-4 gap-3">
          {recapAwardsList.map((a) => (
            <div key={a.title} className="bg-slate-950/80 border-2 border-amber-500/70 rounded-2xl px-3 py-3 flex flex-col items-center">
              <div className="text-4xl">{a.emoji}</div>
              <div className="text-lg font-black text-amber-400 uppercase">{a.title}</div>
              <div className="text-2xl font-black text-white">{a.winner}</div>
              <div className="text-base text-slate-300">{a.detail}</div>
            </div>
          ))}
        </div>
      )}
      {seasonRows.length > 0 && (
        <div className="w-full bg-slate-950/80 border-2 border-blue-800 rounded-2xl p-4">
          <div className="text-2xl font-black text-amber-400 uppercase mb-2">Season standings</div>
          <SeasonTable rows={seasonRows} big />
        </div>
      )}
      {recapMomentsList.length > 0 && (
        <div className="w-full text-left text-xl lg:text-2xl text-slate-200 flex flex-col gap-1">
          {recapMomentsList.map((m) => (
            <div key={m}>• {m}</div>
          ))}
        </div>
      )}
      <button
        onClick={shareRecap}
        className="px-8 py-3 rounded-full bg-gradient-to-r from-emerald-500 to-emerald-600 text-slate-950 font-black text-xl flex items-center gap-2">
        <Share2 className="w-6 h-6" /> Save recap card
      </button>
    </div>
  );
}

function Podium({id}: {id: ContestantId}) {
  const {contestants, activeClue, activeSelector, currentRound, reactions} = useGame();
  const c = contestants[id];
  const buzzed = activeClue?.buzzedContestantId === id && !(activeClue.isBonusWager && !activeClue.bonusWagerLocked);
  const control = activeSelector === id && !activeClue && currentRound !== 'FINAL_SHOWDOWN';
  const colors = seatColors(c);
  const team = teamByCode(c.team);
  return (
    <ScoreFx value={c.score} className="relative rounded-t-2xl">
    <ReactionFloat reactions={reactions} seat={id} />
    <div
      className={`w-[min(28vw,360px)] rounded-t-2xl border-2 overflow-hidden ${
        buzzed
          ? 'border-amber-400 ring-4 ring-amber-400/60 bg-amber-500/20'
          : c.reaction === 'correct'
          ? 'border-emerald-400 bg-emerald-950/50'
          : c.reaction === 'wrong'
          ? 'border-rose-500 bg-rose-950/50'
          : control
          ? 'border-amber-500/80 bg-slate-900'
          : 'border-slate-700 bg-slate-900'
      }`}>
      <div className={`h-1.5 ${buzzed ? 'bg-amber-400 animate-pulse' : ''}`} style={buzzed ? undefined : {background: `linear-gradient(90deg, ${colors.deep}, ${colors.accent})`}} />
      <div className="px-4 py-[clamp(0.15rem,0.8vh,0.5rem)] flex items-center justify-center gap-2 text-[clamp(1rem,2.8vh,1.5rem)] font-black uppercase truncate">
        {control && <Star className="w-5 h-5 fill-amber-400 text-amber-400 shrink-0" />}
        <span className="truncate">{c.name}</span>
        {team && (
          <span className="shrink-0 text-[0.6em] px-1.5 rounded" style={{background: team.primary, color: team.secondary}}>
            {team.code}
          </span>
        )}
        {isOnFire(c) && (
          <span className="flex items-center text-orange-400 shrink-0 animate-pulse" title={`${c.streak} in a row`}>
            <Flame className="w-6 h-6 fill-orange-500" />
            {c.streak}
          </span>
        )}
      </div>
      <div className={`pb-[clamp(0.15rem,1vh,0.75rem)] text-center font-mono font-black text-[clamp(1.25rem,4.4vh,2.25rem)] ${c.score >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
        <AnimatedMoney value={c.score} />
      </div>
    </div>
    </ScoreFx>
  );
}
