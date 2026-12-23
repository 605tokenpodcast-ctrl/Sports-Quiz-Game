// Pick the team colors for your podium, buzzer and score (colors and city letters only, no logos).
import {TEAMS} from '../game/teams';

export default function TeamPicker({value, onPick}: {value?: string; onPick: (code: string | undefined) => void}) {
  return (
    <div className="w-full text-left" data-team-picker>
      <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">Your team colors</div>
      <div className="grid grid-cols-8 gap-1">
        {TEAMS.map((t) => (
          <button
            key={t.code}
            type="button"
            onClick={() => onPick(value === t.code ? undefined : t.code)}
            aria-label={`${t.name} colors`}
            aria-pressed={value === t.code}
            title={t.name}
            style={{background: `linear-gradient(135deg, ${t.primary} 55%, ${t.secondary} 55%)`}}
            className={`min-h-[34px] rounded-md text-[9px] font-black text-white [text-shadow:0_1px_2px_rgba(0,0,0,0.9)] border-2 transition-transform active:scale-90 ${
              value === t.code ? 'border-white scale-110 ring-2 ring-amber-300' : 'border-transparent'
            }`}>
            {t.code}
          </button>
        ))}
      </div>
    </div>
  );
}
