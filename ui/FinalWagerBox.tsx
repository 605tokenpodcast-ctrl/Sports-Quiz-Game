// The Final Showdown wager box, on the host and on phones. It starts empty (it used to start at
// the whole bank, so one tap on the lock button bet everything) and has quick buttons instead.
import React from 'react';
import {clampFinalWager} from '../game/rules';

type Props = {
  /** The input's accessible name. */
  label: string;
  /** This player's score. They can bet all of it. */
  score: number;
  /** The amount entered, or null while the box is empty. */
  value: number | null;
  onChange: (wager: number | null) => void;
};

export default function FinalWagerBox({label, score, value, onChange}: Props) {
  const quick = [
    {text: '$0', amount: 0},
    ...(score > 0
      ? [
          {text: 'HALF', amount: Math.floor(score / 2)},
          {text: 'ALL IN', amount: score},
        ]
      : []),
  ];
  return (
    <div data-final-wager className="w-full flex flex-col gap-2">
      <div className="flex items-center justify-center gap-2">
        <span className="text-base font-bold text-amber-400">$</span>
        <input
          aria-label={label}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          placeholder="Your wager"
          value={value ?? ''}
          onChange={(e) => {
            // Digits only, so the box shows what was typed. More than the limit becomes the limit.
            const digits = e.target.value.replace(/\D/g, '');
            onChange(digits === '' ? null : clampFinalWager(Number(digits), score));
          }}
          className="min-w-0 flex-1 bg-slate-900 border border-amber-400 text-amber-400 text-base font-black px-3 py-1.5 rounded-lg text-center placeholder:text-amber-400/40 placeholder:font-bold"
        />
      </div>
      <div className={score > 0 ? 'grid grid-cols-3 gap-2' : 'grid gap-2'}>
        {quick.map((q) => (
          <button
            key={q.text}
            type="button"
            onClick={() => onChange(q.amount)}
            className="min-h-[44px] px-2 bg-blue-950 hover:bg-blue-800 text-blue-200 border border-blue-700 rounded-lg text-xs font-bold active:scale-95">
            {q.text}
          </button>
        ))}
      </div>
    </div>
  );
}
