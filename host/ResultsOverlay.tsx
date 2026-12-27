// The end of game results.
import {RotateCw, Trophy, Edit3, Share2, FileText, Shapes} from 'lucide-react';
import {MenuOverlay, gameAudio} from '../utils/helper';
import {TOPICS} from '../game/topics';
import {AnswerFormat, FORMAT_OPTIONS, OPPONENT_OPTIONS, TriviaTier} from '../utils/leaderboard';
import {IMG_TROPHY, SeasonTable} from '../ui/shared';
import {useGame} from '../game/GameContext';
import {PickemCard} from '../ui/Pickem';
import {Confetti} from '../ui/fx';
import UpdateReady from '../ui/UpdateReady';
import {recapMoney as money, resultHeadline} from '../game/recap';

export default function ResultsOverlay() {
  const {
    playerName,
    topic,
    highScoreCelebration,
    difficulty,
    answerMode,
    gameState,
    contestants,
    matchStats,
    openTagEditorModal,
    currentOpponentMode,
    startMatch,
    setGameState,
    activeContestantsList,
    openLeaderboardWithConfig,
    recapMomentsList,
    recapAwardsList,
    shareRecap,
    exportShowNotes,
    pickem,
    openPickem,
    setPickemPick,
    finishPickem,
    hostPlays,
    seasonRows,
    episodeCode,
    isTwoPlayerMode,
    isClientConnected,
  } = useGame();
  // "You" only when one person plays on this device: not a laptop that only hosts, nor pass and play.
  const me = hostPlays && !(isTwoPlayerMode && !isClientConnected) ? 'player' : null;
  const result = resultHeadline(activeContestantsList.map((id) => contestants[id]), me);
  return (
    <>
      {(gameState.status === 'VICTORY' || gameState.status === 'GAME_OVER') && (
        <MenuOverlay tone={gameState.status === 'VICTORY' ? 'victory' : 'danger'} zIndex={60}>
          <div className="w-full max-w-md bg-slate-900 border-2 border-amber-400 rounded-2xl p-4 sm:p-5 shadow-2xl flex flex-col items-center text-center">
            {gameState.status === 'VICTORY' && <Confetti />}
            {/* Trophy Icon */}
            <div className="relative w-14 h-14 sm:w-16 sm:h-16 mb-1">
              <img
                src={IMG_TROPHY}
                alt="Championship Trophy"
                className="anim-trophy-drop w-full h-full object-contain filter drop-shadow-[0_0_15px_rgba(245,158,11,0.6)]"
              />
            </div>

            <h1 data-result-title className="anim-pop w-full text-xl sm:text-2xl md:text-3xl font-black text-amber-400 tracking-wider uppercase mb-1 break-words">
              {result.title}
            </h1>

            <p data-result-line className="text-sm text-slate-200 mb-3">{result.line}</p>

            {/* High Score Celebration Banner */}
            {highScoreCelebration && (
              <div className="w-full bg-gradient-to-r from-amber-500/20 via-yellow-400/30 to-amber-500/20 border-2 border-amber-400 rounded-xl p-2.5 mb-2 text-center">
                <div className="text-xs font-black text-amber-300 uppercase flex items-center justify-center gap-1">
                  <Trophy className="w-4 h-4 fill-amber-400 text-amber-400" />
                  <span>
                    {highScoreCelebration.isHighScore
                      ? `★ New best score: ${highScoreCelebration.name}!`
                      : `★ ${highScoreCelebration.name}: #${highScoreCelebration.rank} on the leaderboard!`}
                  </span>
                </div>
                <div className="text-[10px] text-slate-200 mt-0.5">
                  {OPPONENT_OPTIONS.find((o) => o.id === highScoreCelebration.opponent)?.label},{' '}
                  {FORMAT_OPTIONS.find((o) => o.id === highScoreCelebration.format)?.shortLabel},{' '}
                  {highScoreCelebration.length === 'SHORT' ? 'Short Game' : 'Full Game'}
                  {highScoreCelebration.topic !== 'NFL' && `, ${TOPICS[highScoreCelebration.topic].label}`}
                </div>
              </div>
            )}

            {/* Score Breakdown Card */}
            <div className="w-full bg-slate-950/90 border border-blue-800 rounded-xl p-3 mb-2.5 text-left">
              <div className="text-[10px] font-bold text-amber-300 uppercase tracking-wider mb-1.5 text-center border-b border-slate-800 pb-1">
                Final Match Bankroll Standings
              </div>
              <div className="flex flex-col gap-1">
                {activeContestantsList
                  .map((id) => contestants[id])
                  .sort((a, b) => b.score - a.score)
                  .map((c, idx) => (
                    <div
                      key={c.id}
                      className={`flex items-center justify-between p-1.5 rounded-lg border text-xs ${
                        c.id === 'player' || c.id === 'player2'
                          ? 'bg-amber-950/40 border-amber-500 font-bold'
                          : 'bg-slate-900 border-slate-800'
                      }`}>
                      <div className="flex items-center gap-1.5">
                        <span className="font-black text-amber-400">#{idx + 1}</span>
                        <span className="text-slate-200 truncate max-w-[140px]">{c.name}</span>
                      </div>
                      <span
                        className={`font-black ${
                          c.score >= 0 ? 'text-amber-400' : 'text-rose-400'
                        }`}>
                        {money(c.score)}
                      </span>
                    </div>
                  ))}
              </div>
            </div>

            {seasonRows.length > 0 && (
              <div className="w-full bg-slate-950/90 border border-amber-500/40 rounded-xl p-2 mb-2.5 text-left">
                <div className="text-[10px] font-bold text-amber-300 uppercase tracking-wider mb-1 text-center">Season standings</div>
                <SeasonTable rows={seasonRows.slice(0, 5)} />
              </div>
            )}

            {/* Awards, also on the recap card */}
            {recapAwardsList.length > 0 && (
              <div className="w-full grid grid-cols-2 gap-1.5 mb-2.5">
                {recapAwardsList.map((a) => (
                  <div key={a.title} className="bg-slate-950/90 border border-amber-500/60 rounded-xl p-2 text-center">
                    <div className="text-[10px] font-black text-amber-300 uppercase tracking-wider">
                      {a.emoji} {a.title}
                    </div>
                    <div className="text-xs font-black text-white truncate">{a.winner}</div>
                    <div className="text-[10px] text-slate-400">{a.detail}</div>
                  </div>
                ))}
              </div>
            )}

            {/* Best moments, also on the recap card */}
            {recapMomentsList.length > 0 && (
              <div className="w-full bg-slate-950/90 border border-blue-800 rounded-xl p-2.5 mb-2.5 text-left">
                <div className="text-[10px] font-bold text-amber-300 uppercase tracking-wider mb-1 text-center">Best Moments</div>
                {recapMomentsList.map((m) => (
                  <div key={m} className="text-[11px] text-slate-200 leading-snug">• {m}</div>
                ))}
              </div>
            )}

            {/* Match Career Stats */}
            <div className="w-full grid grid-cols-3 gap-1.5 mb-3 text-center">
              <div className="bg-slate-950 p-1.5 rounded-lg border border-slate-800">
                <div className="text-[9px] text-slate-400">Questions</div>
                <div className="text-xs font-black text-white">{matchStats.totalQuestions}</div>
              </div>
              <div className="bg-slate-950 p-1.5 rounded-lg border border-slate-800">
                <div className="text-[9px] text-slate-400">Daily Doubles</div>
                <div className="text-xs font-black text-amber-400">{matchStats.bonusWagersHit}</div>
              </div>
              <div className="bg-slate-950 p-1.5 rounded-lg border border-slate-800">
                <div className="text-[9px] text-slate-400">Accuracy</div>
                <div className="text-xs font-black text-emerald-400">
                  {matchStats.playerCorrect + matchStats.playerWrong > 0
                    ? `${Math.round(
                        (matchStats.playerCorrect /
                          (matchStats.playerCorrect + matchStats.playerWrong)) *
                          100
                      )}%`
                    : '100%'}
                </div>
              </div>
            </div>

            {/* Buttons: Leaderboard, Rematch, Edit Tag */}
            <div className="w-full flex flex-col gap-2">
              <button
                onClick={shareRecap}
                className="min-w-[48px] min-h-[44px] w-full py-2.5 rounded-full bg-gradient-to-r from-emerald-500 to-emerald-600 hover:from-emerald-400 text-slate-950 font-black text-xs sm:text-sm shadow-md transition-transform active:scale-95 flex items-center justify-center gap-2">
                <Share2 className="w-4 h-4" />
                <span>SHARE RECAP CARD</span>
              </button>

              <button
                onClick={exportShowNotes}
                data-show-notes
                className="min-w-[48px] min-h-[44px] w-full py-2 rounded-full border border-emerald-500/70 bg-slate-950/70 hover:border-emerald-300 text-emerald-200 font-black text-xs sm:text-sm flex items-center justify-center gap-2">
                <FileText className="w-4 h-4" />
                <span>SHOW NOTES (every clue + stumper)</span>
              </button>

              {/* Pick'em is about next week's football games. */}
              {topic !== 'NFL' ? null : pickem ? (
                <PickemCard
                  pickem={pickem}
                  seat={hostPlays ? 'player' : null}
                  contestants={contestants}
                  lineup={activeContestantsList}
                  onPick={(gameId, team) => setPickemPick(gameId, team, 'player')}
                  onLock={() => setPickemPick(null, null, 'player', true)}
                  onSave={finishPickem}
                />
              ) : (
                <button
                  onClick={openPickem}
                  data-open-pickem
                  className="min-w-[48px] min-h-[44px] w-full py-2 rounded-full border border-emerald-500/70 bg-slate-950/70 hover:border-emerald-300 text-emerald-200 font-black text-xs sm:text-sm flex items-center justify-center gap-2">
                  <span>🏈 PICK'EM FOR NEXT WEEK</span>
                </button>
              )}

              {episodeCode && (
                <div className="w-full rounded-xl border border-amber-500/60 bg-slate-950/80 px-3 py-2 text-center">
                  <div className="text-[10px] font-bold text-amber-300 uppercase tracking-wider">Episode code</div>
                  <div className="text-xl font-black text-white tracking-widest">{episodeCode}</div>
                  <div className="text-[10px] text-slate-400">Anyone who enters it gets these same boards until {topic === 'NFL' ? "Tuesday's question refresh" : 'the next new categories come in'}.</div>
                </div>
              )}

              <button
                onClick={() => openLeaderboardWithConfig(currentOpponentMode, difficulty as TriviaTier, answerMode as AnswerFormat)}
                className="min-w-[48px] min-h-[44px] w-full py-2.5 rounded-full bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 text-slate-950 font-black text-xs sm:text-sm shadow-md transition-transform active:scale-95 flex items-center justify-center gap-2">
                <Trophy className="w-4 h-4 fill-slate-950" />
                <span>VIEW LEADERBOARD STANDINGS</span>
              </button>

              <UpdateReady />
              <button
                onClick={startMatch}
                className="min-w-[48px] min-h-[44px] w-full py-2.5 rounded-full bg-slate-950 hover:bg-slate-800 border border-slate-700 text-white font-black text-xs sm:text-sm shadow-md transition-transform active:scale-95 flex items-center justify-center gap-2">
                <RotateCw className="w-4 h-4" />
                PLAY AGAIN
              </button>

              {/* Back to the start screen, where the question mode and the settings are. The room stays open. */}
              <button
                onClick={() => {
                  gameAudio.playCrispClick();
                  setGameState((prev) => ({...prev, status: 'START'}));
                }}
                className="min-w-[48px] min-h-[44px] w-full py-2 rounded-full bg-slate-950 hover:bg-slate-800 border border-slate-700 text-slate-200 font-bold text-xs flex items-center justify-center gap-2">
                <Shapes className="w-4 h-4" />
                CHANGE QUESTION MODE OR SETTINGS
              </button>

              <button
                onClick={openTagEditorModal}
                className="min-w-[44px] min-h-[44px] w-full py-2 rounded-full bg-blue-950 hover:bg-blue-900 border border-blue-700 text-blue-200 font-bold text-xs flex items-center justify-center gap-1.5 transition-colors">
                <Edit3 className="w-3.5 h-3.5 text-amber-400" />
                <span>Change Contestant Tag ({playerName})</span>
              </button>
            </div>
          </div>
        </MenuOverlay>
      )}
    </>
  );
}
