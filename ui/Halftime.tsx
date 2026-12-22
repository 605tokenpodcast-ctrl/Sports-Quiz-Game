// Halftime between Round 1 and Round 2: the standings, each player's best clue, and who picks first.
import type React from 'react';
import type {Contestant, ContestantId} from '../game/types';
import type {Halftime} from '../game/halftime';
import TimeLeft from '../utils/TimeLeft';
import {seatColors} from './fx';

export default function HalftimeCard({
  halftime,
  contestants,
  onSkip,
  big = false,
}: {
  halftime: Halftime | null;
  contestants: Record<ContestantId, Contestant>;
  onSkip?: () => void;
  big?: boolean;
}) {
  if (!halftime) return null;
  const picker = contestants[halftime.picker]?.name ?? 'The trailing player';
  return (
    <div className="fixed inset-0 z-[70] bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-3" data-halftime>
      <div className={`anim-pop w-full ${big ? 'max-w-4xl p-8' : 'max-w-md p-4 sm:p-5'} turf-field rounded-2xl border-4 border-white/80 shadow-2xl text-center`}>
        <div className={`font-black italic text-white tracking-tight drop-shadow-[0_4px_0_rgba(0,0,0,0.5)] ${big ? 'text-7xl' : 'text-4xl'}`}>HALFTIME</div>
        <div className={`font-bold uppercase tracking-[0.3em] text-emerald-100 mb-3 ${big ? 'text-xl' : 'text-[11px]'}`}>Round 1 is in the books</div>
        <div className="flex flex-col gap-2">
          {halftime.rows.map((r, i) => {
            const colors = seatColors({id: r.id, team: contestants[r.id]?.team});
            return (
              <div
                key={r.id}
                style={{'--d': `${150 + i * 120}ms`, borderColor: colors.accent} as React.CSSProperties}
                className={`anim-flip-in flex items-center gap-3 rounded-xl border-2 bg-slate-950/85 text-left ${big ? 'px-5 py-3' : 'px-3 py-2'}`}>
                <span className={`font-black text-amber-300 ${big ? 'text-3xl w-10' : 'text-lg w-6'}`}>{i + 1}</span>
                <span className="flex-1 min-w-0">
                  <span className={`block font-black text-white truncate ${big ? 'text-2xl' : 'text-sm'}`}>{r.name}</span>
                  <span className={`block text-slate-300 truncate ${big ? 'text-base' : 'text-[11px]'}`}>
                    {r.best ? `Best clue: $${r.best.value.toLocaleString()} in ${r.best.category}` : 'Still looking for a first big play'}
                  </span>
                </span>
                <span className={`font-mono font-black ${r.score >= 0 ? 'text-emerald-300' : 'text-rose-400'} ${big ? 'text-3xl' : 'text-lg'}`}>
                  {r.score < 0 ? '-' : ''}${Math.abs(r.score).toLocaleString()}
                </span>
              </div>
            );
          })}
        </div>
        <div className={`mt-3 font-black text-amber-300 ${big ? 'text-2xl' : 'text-sm'}`}>{picker} picks first in Round 2.</div>
        <div className={`mt-1 text-emerald-100/80 ${big ? 'text-lg' : 'text-[11px]'}`}>
          Round 2 starts in <TimeLeft c={{endsAt: halftime.endsAt, leftMs: 0}} format="seconds" />
        </div>
        {onSkip && (
          <button onClick={onSkip} className="mt-3 min-h-[44px] px-6 rounded-full bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-sm shadow-lg">
            Start Round 2
          </button>
        )}
      </div>
    </div>
  );
}
