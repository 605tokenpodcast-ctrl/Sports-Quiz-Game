// Game show effects shared by the host, the phones and the stream screen: animated scores,
// timer bars, splash screens, the answer reveal and confetti. All motion is CSS (index.css),
// so nothing here runs every frame on a phone except the short score count.
import React, {useEffect, useRef, useState} from 'react';
import {msLeft, isRightChoice} from '../game/rules';
import type {ActiveClueState, Countdown, Contestant} from '../game/types';
import {teamByCode, brightColor} from '../game/teams';
import {gameAudio} from '../utils/helper';

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** A dollar amount that counts up or down to its new value. */
export function AnimatedMoney({value, className}: {value: number; className?: string}) {
  const [shown, setShown] = useState(value);
  const fromRef = useRef(value);
  useEffect(() => {
    const from = fromRef.current;
    fromRef.current = value;
    if (from === value || reducedMotion()) {
      setShown(value);
      return;
    }
    const start = performance.now();
    const ms = 650;
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / ms);
      const eased = 1 - Math.pow(1 - k, 3);
      setShown(Math.round(from + (value - from) * eased));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <span className={className}>{shown < 0 ? '-' : ''}${Math.abs(shown).toLocaleString()}</span>;
}

/** The last change to a score, for the "+$400" chip and the green/red flash. */
export function useScoreChange(value: number) {
  const prev = useRef(value);
  const [change, setChange] = useState<{delta: number; key: number} | null>(null);
  useEffect(() => {
    const delta = value - prev.current;
    prev.current = value;
    if (!delta) return;
    setChange({delta, key: Date.now()});
    const t = window.setTimeout(() => setChange(null), 1400);
    return () => window.clearTimeout(t);
  }, [value]);
  return change;
}

/** Wraps a score: flashes green or red and floats the change up when it moves. */
export function ScoreFx({value, children, className = '', as = 'div'}: {value: number; children: React.ReactNode; className?: string; as?: 'div' | 'span'}) {
  const change = useScoreChange(value);
  const Tag = as;
  return (
    <Tag className={`relative ${className} ${change ? (change.delta > 0 ? 'anim-flash-green' : 'anim-flash-red') : ''}`}>
      {children}
      {change && (
        <span
          key={change.key}
          aria-hidden
          // The amount is drawn by CSS (index.css .score-delta), so it isn't read twice or copied as text.
          data-delta={`${change.delta > 0 ? '+' : '-'}$${Math.abs(change.delta).toLocaleString()}`}
          className={`score-delta anim-float-up pointer-events-none absolute left-1/2 -top-1 z-30 whitespace-nowrap rounded-full px-1.5 py-0.5 text-[10px] sm:text-xs font-black shadow-lg ${
            change.delta > 0 ? 'bg-emerald-400 text-slate-950' : 'bg-rose-500 text-white'
          }`}
        />
      )}
    </Tag>
  );
}

/**
 * How much of a countdown is left, as a bar that drains and turns red near the end.
 * `ticks`: play a soft tick each second for the last 3 seconds (on the device that answers).
 */
export function TimerBar({c, ticks = false, className = '', dangerMs = 3000}: {c: Countdown; ticks?: boolean; className?: string; dangerMs?: number}) {
  const left = msLeft(c, Date.now());
  const total = Math.max(left, c.totalMs ?? left, 1);
  const running = c.endsAt !== null;
  const [danger, setDanger] = useState(left <= dangerMs);
  useEffect(() => {
    const now = msLeft(c, Date.now());
    setDanger(now <= dangerMs);
    if (!running) return;
    const timers: number[] = [];
    if (now > dangerMs) timers.push(window.setTimeout(() => setDanger(true), now - dangerMs));
    if (ticks) {
      for (let s = 3; s >= 1; s--) {
        const at = now - s * 1000;
        if (at >= 0) timers.push(window.setTimeout(() => gameAudio.playTick(s === 1), at));
      }
    }
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [c.endsAt, c.leftMs, running, ticks, dangerMs]);
  return (
    <div className={`w-full h-2 rounded-full bg-slate-950/80 border border-slate-700/80 overflow-hidden ${className}`} role="progressbar" aria-label="Time left" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((left / total) * 100)}>
      <div
        key={`${c.endsAt}-${c.leftMs}`}
        className={`h-full w-full rounded-full transition-colors duration-300 ${running ? 'anim-timer' : ''} ${danger ? 'bg-rose-500' : 'bg-gradient-to-r from-amber-400 to-emerald-400'}`}
        style={
          running
            ? ({'--start': left / total, '--dur': `${left}ms`} as React.CSSProperties)
            : {transform: `scaleX(${left / total})`, transformOrigin: 'left center'}
        }
      />
    </div>
  );
}

/** A countdown as a ring, for the big phone buzzer. */
export function TimerRing({c, className = '', color = '#fbbf24'}: {c: Countdown; className?: string; color?: string}) {
  const left = msLeft(c, Date.now());
  const total = Math.max(left, c.totalMs ?? left, 1);
  const running = c.endsAt !== null;
  return (
    <svg viewBox="0 0 100 100" className={`-rotate-90 ${className}`} aria-hidden>
      <circle cx="50" cy="50" r="46" fill="none" stroke="rgba(15,23,42,0.35)" strokeWidth="6" />
      <circle
        key={`${c.endsAt}-${c.leftMs}`}
        cx="50"
        cy="50"
        r="46"
        fill="none"
        stroke={color}
        strokeWidth="6"
        strokeLinecap="round"
        pathLength={100}
        strokeDasharray={100}
        className={running ? 'anim-ring' : ''}
        style={running ? ({'--len': 100, '--start': left / total, '--dur': `${left}ms`} as React.CSSProperties) : {strokeDashoffset: 100 * (1 - left / total)}}
      />
    </svg>
  );
}

export type SplashKind = 'DAILY_DOUBLE' | 'GO_FOR_TWO' | 'PICK_SIX';

const SPLASH: Record<SplashKind, {title: string; sub: string; from: string; to: string}> = {
  DAILY_DOUBLE: {title: 'DAILY DOUBLE!', sub: 'Name your wager', from: '#f59e0b', to: '#b45309'},
  GO_FOR_TWO: {title: 'GOING FOR TWO!', sub: 'One more from the same column', from: '#10b981', to: '#047857'},
  PICK_SIX: {title: 'PICK-SIX!', sub: 'Jumped on the miss', from: '#ef4444', to: '#9f1239'},
};

/**
 * Watches the open clue and returns a splash to show when a Daily Double opens, a player
 * goes for two, or a pick-six pays out. `sound`: play its sting here (the host and stream screen).
 */
export function useSplash(clue: ActiveClueState | null, sound = false): SplashKind | null {
  const [splash, setSplash] = useState<SplashKind | null>(null);
  const seen = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!clue) return;
    const id = clue.clue.id;
    let kind: SplashKind | null = null;
    if (clue.pickSix && !seen.current.has(`${id}:six`)) {
      seen.current.add(`${id}:six`);
      kind = 'PICK_SIX';
    } else if (clue.goForTwo?.stage === 'playing' && !seen.current.has(`${id}:two`)) {
      seen.current.add(`${id}:two`);
      kind = 'GO_FOR_TWO';
    } else if (clue.isBonusWager && !clue.goForTwo && !clue.bonusWagerLocked && !seen.current.has(`${id}:dd`)) {
      seen.current.add(`${id}:dd`);
      kind = 'DAILY_DOUBLE';
    }
    if (!kind) return;
    if (sound) {
      if (kind === 'PICK_SIX') gameAudio.playCrowdCheer();
      else gameAudio.playDailyDouble();
    }
    setSplash(kind);
    const t = window.setTimeout(() => setSplash(null), 1700);
    // A wager locked while the splash is up re-runs this effect before the timer fires. Take the
    // splash down then: cancelling only the timer left it over the clue and the board for good.
    return () => {
      window.clearTimeout(t);
      setSplash(null);
    };
  }, [clue?.clue.id, clue?.pickSix, clue?.goForTwo?.stage, clue?.isBonusWager, clue?.bonusWagerLocked, sound]);
  return splash;
}

/** The full-screen burst. Taps go through it, so it never blocks a wager or a buzz. */
export function Splash({kind, big = false}: {kind: SplashKind | null; big?: boolean}) {
  if (!kind) return null;
  const s = SPLASH[kind];
  return (
    <div className="fixed inset-0 z-[95] pointer-events-none flex items-center justify-center overflow-hidden" data-splash={kind}>
      <div className="anim-splash-bg absolute inset-0 bg-slate-950/70" />
      <div
        className="anim-splash-bg anim-rays absolute w-[220vmax] h-[220vmax] opacity-60"
        style={{background: `repeating-conic-gradient(${s.from}55 0deg 10deg, transparent 10deg 20deg)`}}
      />
      <div className="anim-splash relative text-center px-4">
        <div
          className={`font-black italic tracking-tight leading-none drop-shadow-[0_6px_0_rgba(0,0,0,0.6)] ${big ? 'text-[clamp(3rem,12vw,10rem)]' : 'text-5xl sm:text-7xl'}`}
          style={{color: '#fff', WebkitTextStroke: `3px ${s.to}`, textShadow: `0 0 30px ${s.from}`}}>
          {s.title}
        </div>
        <div className={`mt-2 font-black uppercase tracking-[0.3em] text-amber-200 ${big ? 'text-3xl' : 'text-sm sm:text-lg'}`}>{s.sub}</div>
      </div>
    </div>
  );
}

/**
 * After a clue: the right answer, with the choices marked (right one green, missed picks red).
 * `wrongPicks` are the answers players gave that were wrong.
 */
export function AnswerReveal({clue, showChoices, big = false}: {clue: ActiveClueState; showChoices: boolean; big?: boolean}) {
  const answer = clue.clue.correctAnswer;
  if (clue.phase !== 'REVEALED' || !answer) return null;
  const wrong = new Set((clue.wrongPicks ?? []).map((w) => w.toLowerCase()));
  const options = showChoices ? clue.options : [];
  return (
    <div className="w-full flex flex-col gap-2 mb-2" data-answer-reveal>
      <div
        className={`anim-flip-in w-full rounded-xl border-2 border-emerald-300 bg-gradient-to-b from-emerald-500 to-emerald-700 px-3 py-2 shadow-[0_0_24px_rgba(52,211,153,0.45)] text-center ${big ? 'py-3' : ''}`}>
        <div className={`font-black uppercase tracking-[0.25em] text-emerald-100/90 ${big ? 'text-sm' : 'text-[10px]'}`}>The answer</div>
        <div className={`font-black text-white leading-tight ${big ? 'text-3xl lg:text-4xl' : 'text-lg sm:text-2xl'}`}>{answer}</div>
      </div>
      {options.length > 0 && (
        <div className={`grid gap-1.5 ${options.length > 4 ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-2'}`}>
          {options.map((opt, i) => {
            const right = isRightChoice(opt, clue.clue);
            const missed = !right && wrong.has(opt.toLowerCase());
            return (
              <div
                key={`${opt}-${i}`}
                style={{'--d': `${120 + i * 60}ms`} as React.CSSProperties}
                className={`anim-flip-in rounded-lg border px-2 py-1 text-[11px] sm:text-xs font-bold flex items-center gap-1.5 text-left ${
                  right
                    ? 'bg-emerald-500/25 border-emerald-400 text-emerald-200'
                    : missed
                    ? 'bg-rose-600/25 border-rose-500 text-rose-200 line-through decoration-2'
                    : 'bg-slate-950/60 border-slate-800 text-slate-500'
                }`}>
                <span className="font-black">{String.fromCharCode(65 + i)}</span>
                <span className="truncate">{opt}</span>
                {right && <span className="ml-auto">✓</span>}
                {missed && <span className="ml-auto no-underline">✗</span>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Confetti for the winner. Thirty-six pieces, pure CSS, gone after a few seconds. */
export function Confetti({colors = ['#fbbf24', '#34d399', '#60a5fa', '#f472b6', '#ffffff']}: {colors?: string[]}) {
  const [pieces] = useState(() =>
    Array.from({length: 36}, (_, i) => ({
      left: Math.random() * 100,
      d: Math.random() * 1.2,
      fall: 2.4 + Math.random() * 1.8,
      drift: (Math.random() - 0.5) * 160,
      spin: 360 + Math.random() * 720,
      color: colors[i % colors.length],
      wide: Math.random() > 0.5,
    }))
  );
  return (
    <div className="pointer-events-none fixed inset-0 z-[96] overflow-hidden" aria-hidden>
      {pieces.map((p, i) => (
        <span
          key={i}
          className="confetti-piece"
          style={
            {
              left: `${p.left}%`,
              background: p.color,
              width: p.wide ? 12 : 7,
              '--d': `${p.d}s`,
              '--fall': `${p.fall}s`,
              '--drift': `${p.drift}px`,
              '--spin': `${p.spin}deg`,
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  );
}

/** A player's team colors as CSS values, or the seat's usual colors when no team is picked. */
export function seatColors(c: Pick<Contestant, 'id' | 'team'>): {accent: string; deep: string; team?: string} {
  const t = teamByCode(c.team);
  if (t) return {accent: brightColor(t), deep: t.primary, team: t.code};
  if (c.id === 'coach') return {accent: '#60a5fa', deep: '#1e3a8a'};
  if (c.id === 'analyst') return {accent: '#34d399', deep: '#065f46'};
  if (c.id === 'player2') return {accent: '#2dd4bf', deep: '#115e59'};
  return {accent: '#fbbf24', deep: '#92400e'};
}

/** The AI trash talk bubble. */
export function TalkBubble({talk, className = ''}: {talk: {name: string; text: string; at: number} | null; className?: string}) {
  if (!talk) return null;
  return (
    <div key={talk.at} className={`anim-bubble pointer-events-none ${className}`} role="status" data-talk>
      <div className="relative rounded-2xl border-2 border-white bg-white text-slate-950 px-3 py-1.5 shadow-2xl text-xs sm:text-sm font-black max-w-[16rem]">
        <span className="text-blue-700">{talk.name}:</span> {talk.text}
        <span className="absolute -bottom-2 left-6 w-3 h-3 bg-white rotate-45 border-r-2 border-b-2 border-white" />
      </div>
    </div>
  );
}
