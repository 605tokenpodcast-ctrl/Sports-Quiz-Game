// The start screen: game settings and the button to start.
import {ClipboardCheck, Play, HelpCircle, Trophy, Users, Shield, User, Smartphone, Edit3, Megaphone, Settings2} from 'lucide-react';
import {gameAudio, MenuOverlay} from '../utils/helper';
import {AIDifficulty, AnswerMode, RemoteSeat, seatLabel} from '../game/types';
import {isVoiceSupported} from '../utils/VoiceAnswerButton';
import {isSpeechSupported} from '../utils/speech';
import {useGame} from '../game/GameContext';
import {TOPICS, TOPIC_LIST, topicFrom} from '../game/topics';
import {recapMoney as money} from '../game/recap';
import {savedGameSummary} from '../utils/savedGame';
import VoiceSettings from './VoiceSettings';
import FlaggedQuestions from './FlaggedQuestions';
import CustomColumn from './CustomColumn';
import PreShowCheck from './PreShowCheck';
import DailyDrive from './DailyDrive';
import {useState} from 'react';
import {readSetting, writeSetting, SETTING_KEYS} from '../utils/deviceSettings';
import InstallAppLink from '../ui/InstallAppLink';
import UpdateReady from '../ui/UpdateReady';

export default function StartMenu() {
  const {
    isClientConnected,
    setIsClientConnected,
    setIsHowToPlayOpen,
    setIsInviteModalOpen,
    playerName,
    difficulty,
    setDifficulty,
    answerMode,
    setAnswerMode,
    gameLength,
    setGameLength,
    topic,
    setTopic,
    episodeCode,
    setEpisodeCode,
    makeEpisodeCode,
    isTwoPlayerMode,
    setIsTwoPlayerMode,
    gameState,
    bankInfo,
    bankStatus,
    loadBank,
    heldBackQuestionsCount,
    unusedCategoryCount,
    totalQuestionCount,
    totalCategoryCount,
    contestants,
    remoteSeats,
    player3Human,
    openTagEditorModal,
    startMatch,
    startButtonRef,
    openLeaderboardWithConfig,
    readAloud,
    categoryDraft,
    setCategoryDraft,
    setReadAloud,
    voiceSpeed,
    setVoiceSpeed,
    screenCount,
    hostPlays,
    setHostPlays,
    savedGame,
    resumeSavedGame,
    discardSavedGame,
  } = useGame();
  const [preShowOpen, setPreShowOpen] = useState(false);
  // First time on this device: the settings are open. After a game, Quick Play keeps them folded away.
  const [settingsOpen, setSettingsOpen] = useState(() => readSetting(SETTING_KEYS.setupSeen) !== 'yes');
  // ?daily=1 (the link in a shared Daily Drive result) opens today's drive once the questions are in.
  const [dailyOpen, setDailyOpen] = useState(() => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('daily') === '1');
  const seatedPhones = Object.keys(remoteSeats).length;
  // With the host not playing, two phones are needed before the game can start, in any two seats:
  // a seat whose phone left the lobby is skipped (Stats Riley can be P3).
  const needsPhones = !hostPlays && seatedPhones < 2;
  return (
    <>
      {gameState.status === 'START' && (
        <MenuOverlay tone="neutral" zIndex={60}>
          <div className="w-full max-w-md bg-gradient-to-b from-slate-900 via-slate-900 to-blue-950 border-2 border-amber-400/80 rounded-2xl p-5 sm:p-6 shadow-2xl flex flex-col items-center text-center">
            {/* Golden Trophy Banner */}
            <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-gradient-to-br from-amber-400 to-amber-600 flex items-center justify-center shadow-lg border border-amber-300 mb-3">
              <Trophy className="w-8 h-8 sm:w-9 sm:h-9 text-slate-950" />
            </div>

            <h1 className="text-xl sm:text-2xl font-black text-amber-400 tracking-wider uppercase mb-1">
              SPORTS ARENA SHOWDOWN
            </h1>
            <p className="text-xs sm:text-sm text-slate-300 mb-3">
              {!bankInfo ? (
                `Loading the ${TOPICS[topic].label} questions...`
              ) : topic === 'NFL' ? (
                <>
                  Face off in NFL trivia with {totalQuestionCount.toLocaleString()} questions in {totalCategoryCount} categories, updated
                  through the {bankInfo.dataThrough}.
                </>
              ) : (
                <>
                  {topic === 'POP' ? 'Movies, TV, music, games and fads from the 1980s to today' : 'Regular Jeopardy-style trivia on any subject'}:{' '}
                  {totalCategoryCount} categories, thrown away as you play them, with new ones added every week.
                </>
              )}
            </p>

            {/* The question mode: each has its own questions, scores and history. */}
            <div className="w-full mb-3 grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="Question mode">
              {TOPIC_LIST.map((t) => (
                <button
                  key={t.id}
                  role="radio"
                  aria-checked={topic === t.id}
                  data-topic={t.slug}
                  onClick={() => {
                    gameAudio.playCrispClick();
                    setTopic(t.id);
                  }}
                  className={`min-w-0 min-h-[64px] py-1.5 px-1 rounded-xl border-2 flex flex-col items-center justify-center transition-all ${
                    topic === t.id
                      ? 'bg-amber-500 text-slate-950 border-amber-200 shadow-md'
                      : 'bg-slate-950/80 text-slate-200 border-slate-700 hover:border-amber-500'
                  }`}>
                  <span className="text-xl leading-none mb-0.5" aria-hidden>{t.emoji}</span>
                  <span className="text-xs font-black leading-tight">{t.label}</span>
                  <span className="text-[9px] leading-tight opacity-80">{t.blurb}</span>
                </button>
              ))}
            </div>

            <UpdateReady />

            {/* A game this device was hosting: pick it back up after a reload or a quit. */}
            {savedGame && (
              <div className="w-full mb-3 p-3 rounded-xl border-2 border-emerald-500 bg-emerald-950/70 text-left">
                <div className="text-xs font-black text-emerald-300 uppercase">{TOPICS[topicFrom(savedGame.topic)].label} game in progress</div>
                <div className="text-[11px] text-slate-200 mt-0.5">
                  {savedGameSummary(savedGame)}.{' '}
                  {(savedGame.isTwoPlayerMode || savedGame.isClientConnected ? (['player', 'player2', 'analyst'] as const) : (['player', 'coach', 'analyst'] as const))
                    .map((id) => `${savedGame.contestants[id].name} ${money(savedGame.contestants[id].score)}`)
                    .join(', ')}
                  .
                </div>
                {Object.keys(savedGame.phoneSeats).length > 0 && (
                  <div className="text-[11px] text-emerald-200 mt-0.5">
                    Phones back: {seatedPhones} of {Object.keys(savedGame.phoneSeats).length}. They rejoin by themselves, or by scanning the code again.
                  </div>
                )}
                <div className="flex gap-2 mt-2">
                  <button
                    onClick={resumeSavedGame}
                    className="flex-1 min-h-[44px] rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-sm">
                    RESUME GAME
                  </button>
                  <button
                    onClick={() => {
                      if (window.confirm('Throw away the game in progress?')) discardSavedGame();
                    }}
                    className="min-h-[44px] px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs">
                    Discard
                  </button>
                </div>
              </div>
            )}

            {/* Contestant Name Bar with fully interactive Edit Tag Modal */}
            <div className="w-full mb-3 bg-slate-950/90 p-2.5 rounded-xl border border-blue-900 flex items-center justify-between text-left shadow-inner">
              <div className="flex items-center gap-2">
                <User className="w-4 h-4 text-amber-400" />
                <span className="text-[11px] text-slate-400">Contestant:</span>
                <span className="text-xs font-black text-amber-300">{playerName}</span>
              </div>
              <button
                onClick={openTagEditorModal}
                className="text-[11px] px-2.5 py-1 bg-gradient-to-r from-blue-900 to-blue-800 hover:from-blue-800 hover:to-blue-700 text-blue-100 rounded-lg border border-blue-600 font-bold flex items-center gap-1 shadow transition-all active:scale-95">
                <Edit3 className="w-3 h-3 text-amber-400" />
                <span>Edit Tag</span>
              </button>
            </div>

            {/* Game Mode: Solo vs Cross-Device vs Pass & Play */}
            <div className="w-full mb-3 text-left">
              <label className="text-[11px] font-bold text-amber-300 uppercase tracking-wider block mb-1">
                Gameplay Mode
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => {
                    gameAudio.playCrispClick();
                    setIsTwoPlayerMode(false);
                    setIsClientConnected(false);
                    setHostPlays(true);
                  }}
                  className={`min-w-[48px] min-h-[44px] py-1.5 px-2 rounded-lg text-xs font-bold border transition-all flex items-center justify-center gap-1.5 ${
                    !isTwoPlayerMode && !isClientConnected
                      ? 'bg-amber-500 text-slate-950 border-amber-300 shadow-md font-black'
                      : 'bg-slate-950/80 text-slate-300 border-slate-700 hover:border-blue-500'
                  }`}>
                  <User className="w-4 h-4" />
                  <span>Solo Champion</span>
                </button>

                <button
                  onClick={() => {
                    gameAudio.playCrispClick();
                    setIsInviteModalOpen(true);
                  }}
                  className={`min-w-[48px] min-h-[44px] py-1.5 px-2 rounded-lg text-xs font-bold border transition-all flex items-center justify-center gap-1.5 ${
                    isClientConnected
                      ? 'bg-emerald-500 text-slate-950 border-emerald-300 shadow-md font-black'
                      : 'bg-slate-950/80 text-emerald-300 border-emerald-600 hover:border-emerald-400'
                  }`}>
                  <Smartphone className="w-4 h-4" />
                  <span>{isClientConnected ? `✓ ${seatedPhones + (hostPlays ? 1 : 0)} Players Linked` : 'Invite Phones (up to 3)'}</span>
                </button>
              </div>
              {Object.keys(remoteSeats).length > 0 && (
                <div className="mt-1.5 text-[11px] text-emerald-300 font-bold">
                  Joined: {(Object.values(remoteSeats) as RemoteSeat[])
                    .sort()
                    .reverse()
                    .map((seat) => `${contestants[seat].name} (${seatLabel(seat)})`)
                    .join(', ')}
                  {!player3Human && ' · Stats Riley (AI) plays the third seat'}
                </div>
              )}
              {/* A laptop on the stream can host without playing, so all three players use phones. */}
              <label
                className={`mt-2 flex items-start gap-2 text-[11px] leading-tight ${
                  seatedPhones > 0 ? 'text-slate-500' : 'text-slate-300 cursor-pointer'
                }`}>
                <input
                  type="checkbox"
                  className="mt-0.5 accent-amber-400"
                  checked={!hostPlays}
                  disabled={seatedPhones > 0}
                  onChange={(e) => {
                    gameAudio.playCrispClick();
                    setHostPlays(!e.target.checked);
                    if (e.target.checked) setIsTwoPlayerMode(false);
                  }}
                />
                <span>
                  <strong className="text-amber-300">This device only hosts.</strong> All 3 players use phones and the first
                  phone to join is P1. Good for a laptop on the stream.
                  {seatedPhones > 0 && ' (Set this before phones join.)'}
                </span>
              </label>
            </div>

            {/* Quick Play: the settings you used last time, one tap away. The rest is in Game settings. */}
            <div className="w-full mb-2 text-[11px] text-slate-300 flex flex-wrap items-center justify-center gap-1" data-setup-summary>
              {[
                difficulty.charAt(0) + difficulty.slice(1).toLowerCase(),
                gameLength === 'SHORT' ? 'Short game' : 'Full game',
                ({STANDARD: '4-Choice', HARD: '8-Choice', EXPERT: 'Typed', VOICE: 'Mic Only'} as Record<AnswerMode, string>)[answerMode],
                ...(categoryDraft ? ['Category draft'] : []),
                ...(readAloud ? ['Read aloud'] : []),
                ...(episodeCode ? [`Episode ${episodeCode}`] : []),
              ].map((t) => (
                <span key={t} className="px-2 py-0.5 rounded-full bg-slate-950/80 border border-slate-700 font-bold">
                  {t}
                </span>
              ))}
            </div>
            {/* Start Button */}
            <button
              ref={startButtonRef}
              autoFocus
              onClick={() => {
                writeSetting(SETTING_KEYS.setupSeen, 'yes');
                startMatch();
              }}
              disabled={needsPhones || bankStatus !== 'ready'}
              className="min-w-[48px] min-h-[48px] w-full py-3 rounded-full bg-gradient-to-r from-amber-400 via-yellow-400 to-amber-500 hover:from-amber-300 text-slate-950 font-black text-base shadow-xl transition-transform active:scale-95 flex items-center justify-center gap-2 mb-3 disabled:opacity-50 disabled:cursor-wait">
              <Play className="w-5 h-5 fill-slate-950" />
              {bankStatus === 'loading'
                ? 'LOADING QUESTIONS...'
                : bankStatus === 'failed'
                ? "QUESTIONS DIDN'T LOAD"
                : needsPhones
                ? `WAITING FOR PHONES (${seatedPhones}/2+)`
                : 'ENTER THE ARENA'}
            </button>
            {bankStatus === 'failed' && (
              <button onClick={loadBank} className="-mt-1 mb-3 text-sm font-black text-amber-300 underline underline-offset-2">
                Check your connection, then tap to try again
              </button>
            )}

            {/* Daily Drive: five questions a day, solo, the same for everyone */}
            <button
              onClick={() => {
                gameAudio.playCrispClick();
                setDailyOpen(true);
              }}
              disabled={bankStatus !== 'ready'}
              className="w-full mb-3 min-h-[44px] flex items-center justify-center gap-2 rounded-xl border border-blue-500/70 bg-blue-950/60 text-sm font-black text-blue-100 hover:border-amber-400 disabled:opacity-50">
              <span className="shrink-0">📅 Daily Drive</span> <span className="text-[11px] font-normal text-blue-200">5 {topic === 'NFL' ? '' : `${TOPICS[topic].label} `}questions, same for everyone today</span>
            </button>
            {dailyOpen && bankStatus === 'ready' && <DailyDrive key={topic} topic={topic} onClose={() => setDailyOpen(false)} />}

            <button
              onClick={() => {
                gameAudio.playCrispClick();
                setSettingsOpen((o) => !o);
              }}
              aria-expanded={settingsOpen}
              className="w-full mb-3 min-h-[44px] flex items-center justify-center gap-1.5 rounded-lg border border-blue-700 bg-blue-950/60 text-xs font-black text-blue-100 hover:border-amber-400">
              <Settings2 className="w-4 h-4 text-amber-400" /> Game settings {settingsOpen ? '▲' : '▼'}
            </button>
            {settingsOpen && (
              <div className="w-full flex flex-col items-center" data-game-settings>
            {/* AI Difficulty Selector */}
            <div className="w-full mb-3 text-left">
              <label className="text-[11px] font-bold text-amber-300 uppercase tracking-wider block mb-1">
                Opponent & Trivia Tier
              </label>
              <div className="grid grid-cols-4 gap-1.5">
                {(['EASY', 'MEDIUM', 'HARD', 'EXPERT'] as AIDifficulty[]).map((d) => (
                  <button
                    key={d}
                    onClick={() => {
                      gameAudio.playCrispClick();
                      setDifficulty(d);
                    }}
                    className={`min-w-[44px] min-h-[44px] py-1 px-1 rounded-lg text-xs font-bold border transition-all ${
                      difficulty === d
                        ? 'bg-amber-500 text-slate-950 border-amber-300 shadow-md font-black scale-[1.02]'
                        : 'bg-slate-950/80 text-slate-300 border-slate-700 hover:border-blue-500'
                    }`}>
                    {d}
                  </button>
                ))}
              </div>
            </div>

            {/* Game Length Selector */}
            <div className="w-full mb-3 text-left">
              <label className="text-[11px] font-bold text-amber-300 uppercase tracking-wider block mb-1">
                Game Length
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    {id: 'FULL', label: 'Full Game', desc: '6 Categories x 5 Clues'},
                    {id: 'SHORT', label: 'Short Game', desc: '5 Categories x 3 Clues'},
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    onClick={() => {
                      gameAudio.playCrispClick();
                      setGameLength(m.id);
                    }}
                    className={`min-w-[44px] min-h-[44px] py-1.5 px-1 rounded-lg border flex flex-col items-center justify-center transition-all ${
                      gameLength === m.id
                        ? 'bg-amber-500 text-slate-950 border-amber-300 shadow-md scale-[1.02]'
                        : 'bg-slate-950/80 text-slate-300 border-slate-700 hover:border-blue-500'
                    }`}>
                    <span className="text-xs font-bold">{m.label}</span>
                    <span className="text-[8px] opacity-80">{m.desc}</span>
                  </button>
                ))}
              </div>
            </div>

            <FlaggedQuestions />

            <CustomColumn />

            <button
              onClick={() => {
                gameAudio.playCrispClick();
                setPreShowOpen(true);
              }}
              className="w-full mb-3 min-h-[40px] flex items-center justify-center gap-1.5 rounded-lg border border-slate-600 bg-slate-950/80 text-xs font-bold text-slate-200 hover:border-amber-500">
              <ClipboardCheck className="w-3.5 h-3.5 text-amber-400" /> Pre-show check
            </button>
            {preShowOpen && <PreShowCheck onClose={() => setPreShowOpen(false)} />}

            {/* Episode code: the same boards on any device, so listeners can play the show's game */}
            <div className="w-full mb-3 text-left">
              <label htmlFor="episode-code" className="text-[11px] font-bold text-amber-300 uppercase tracking-wider block mb-1">
                Episode Code <span className="normal-case font-normal text-slate-400">(optional: same boards for everyone)</span>
              </label>
              <div className="flex gap-1.5">
                <input
                  id="episode-code"
                  key={episodeCode}
                  defaultValue={episodeCode}
                  onBlur={(e) => setEpisodeCode(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') setEpisodeCode((e.target as HTMLInputElement).value);
                  }}
                  placeholder="e.g. F-7KQ2"
                  autoCapitalize="characters"
                  className="flex-1 min-w-0 min-h-[44px] rounded-lg bg-slate-950/80 border border-slate-700 px-3 text-sm font-black tracking-widest text-white uppercase placeholder:font-normal placeholder:tracking-normal placeholder:normal-case placeholder:text-slate-500"
                />
                <button
                  onClick={() => {
                    gameAudio.playCrispClick();
                    episodeCode ? setEpisodeCode('') : makeEpisodeCode();
                  }}
                  className="min-h-[44px] px-3 rounded-lg border border-slate-700 bg-slate-950/80 text-xs font-bold text-slate-200 hover:border-blue-500">
                  {episodeCode ? 'Clear' : 'Make one'}
                </button>
              </div>
              {episodeCode && (
                <p className="text-[10px] text-slate-400 mt-1">
                  Read this code on the show. Anyone who enters it (or opens the link with ?episode={episodeCode}) gets the same boards until the {topic === 'NFL' ? "Tuesday question refresh" : 'next new categories come in'}.
                </p>
              )}
            </div>

            {/* Answer Format Selector */}
            <div className="w-full mb-4 text-left">
              <label className="text-[11px] font-bold text-amber-300 uppercase tracking-wider block mb-1">
                Answer Format Mode
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    {id: 'STANDARD', label: '4-Choice', desc: 'Standard (4-Choice)'},
                    {id: 'HARD', label: '8-Choice', desc: 'Hardcore (8 Curated)'},
                    {id: 'EXPERT', label: 'Typed Text', desc: 'Expert (Fuzzy Match)'},
                    ...(isVoiceSupported ? [{id: 'VOICE', label: 'Mic Only', desc: 'Say Your Answer'}] : []),
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    onClick={() => {
                      gameAudio.playCrispClick();
                      setAnswerMode(m.id as AnswerMode);
                    }}
                    className={`min-w-[44px] min-h-[44px] py-1.5 px-1 rounded-lg border flex flex-col items-center justify-center transition-all ${
                      answerMode === m.id
                        ? 'bg-blue-600 text-white border-blue-400 shadow-md scale-[1.02]'
                        : 'bg-slate-950/80 text-slate-300 border-slate-700 hover:border-blue-500'
                    }`}>
                    <span className="text-xs font-bold">{m.label}</span>
                    <span className="text-[8px] opacity-80">{m.desc}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Category draft */}
            <button
              onClick={() => {
                gameAudio.playCrispClick();
                setCategoryDraft(!categoryDraft);
              }}
              data-category-draft={categoryDraft ? 'on' : 'off'}
              className={`w-full mb-3 min-h-[44px] py-2 px-3 rounded-lg border flex items-center gap-2 text-left transition-all ${
                categoryDraft ? 'bg-emerald-700 text-white border-emerald-400 shadow-md' : 'bg-slate-950/80 text-slate-300 border-slate-700 hover:border-emerald-500'
              }`}>
              <span className="text-base">📋</span>
              <span className="flex flex-col">
                <span className="text-xs font-bold">Category Draft: {categoryDraft ? 'On' : 'Off'}</span>
                <span className="text-[9px] opacity-80">Each round deals extra columns; players take turns striking them</span>
              </span>
            </button>

            {/* Read clues aloud */}
            {isSpeechSupported && (
              <button
                onClick={() => {
                  gameAudio.playCrispClick();
                  setReadAloud(!readAloud);
                }}
                className={`w-full mb-4 min-h-[44px] py-2 px-3 rounded-lg border flex items-center justify-between gap-2 text-left transition-all ${
                  readAloud ? 'bg-blue-600 text-white border-blue-400 shadow-md' : 'bg-slate-950/80 text-slate-300 border-slate-700 hover:border-blue-500'
                }`}>
                <span className="flex items-center gap-2">
                  <Megaphone className="w-4 h-4 shrink-0" />
                  <span className="flex flex-col">
                    <span className="text-xs font-bold">Read Clues Aloud: {readAloud ? 'On' : 'Off'}</span>
                    <span className="text-[9px] opacity-80">
                      {screenCount > 0 ? 'The stream screen reads each clue; ' : 'This device reads each clue; '}
                      buzzers open when it's done
                    </span>
                  </span>
                </span>
              </button>
            )}
            {isSpeechSupported && readAloud && (
              <div className="w-full -mt-2 mb-4 p-2.5 rounded-lg border border-blue-900 bg-slate-950/70">
                <VoiceSettings
                  voiceSpeed={voiceSpeed}
                  setVoiceSpeed={setVoiceSpeed}
                  speaksElsewhere={screenCount > 0}
                />
              </div>
            )}

              </div>
            )}

            {/* Zero-Repeat Protection Badge */}
            <div className="w-full mb-3 px-3 py-1.5 bg-emerald-950/70 border border-emerald-700/80 rounded-xl text-[11px] text-emerald-300 flex items-center justify-between">
              <div className="flex items-center gap-1.5 font-bold">
                <Shield className="w-3.5 h-3.5 text-emerald-400" />
                <span>{topic === 'NFL' ? 'Question Freshness: On' : 'Always new categories'}</span>
              </div>
              <span className="font-mono text-slate-200" data-freshness>
                {topic === 'NFL'
                  ? `${Math.min(heldBackQuestionsCount, totalQuestionCount).toLocaleString()} / ${totalQuestionCount.toLocaleString()} held back`
                  : `${unusedCategoryCount} of ${totalCategoryCount} left`}
              </span>
            </div>
            <div className="w-full text-center text-[10px] text-emerald-400/90 font-medium mb-2">
              {topic === 'NFL'
                ? 'Questions your group saw in the last 90 days are held back.'
                : 'A category your group has played is thrown away and never comes back while there are others.'}{' '}
              Phones that join add what they've seen.
            </div>

            {/* Secondary Buttons: Leaderboards, Phone Duel, Rules */}
            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                onClick={() => openLeaderboardWithConfig()}
                className="text-xs text-amber-300 hover:text-amber-200 flex items-center gap-1 font-bold transition-colors">
                <Trophy className="w-4 h-4 text-amber-400" />
                <span>🏆 Leaderboards</span>
              </button>

              <button
                onClick={() => {
                  gameAudio.playCrispClick();
                  setIsInviteModalOpen(true);
                }}
                className="text-xs text-emerald-300 hover:text-emerald-200 flex items-center gap-1 transition-colors">
                <Users className="w-4 h-4" />
                <span>Play on Separate Device</span>
              </button>

              <button
                onClick={() => {
                  gameAudio.playCrispClick();
                  setIsHowToPlayOpen(true);
                }}
                className="text-xs text-blue-300 hover:text-white flex items-center gap-1 transition-colors">
                <HelpCircle className="w-4 h-4" />
                <span>Rules & Database</span>
              </button>
            </div>
            <InstallAppLink />
          </div>
        </MenuOverlay>
      )}
    </>
  );
}
