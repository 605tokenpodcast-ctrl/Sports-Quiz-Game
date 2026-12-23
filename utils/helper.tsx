// Shared UI helpers: focus, menu overlay and sound effects.
import React, {useEffect, useRef} from 'react';

type OverlayTone = 'neutral' | 'danger' | 'victory';

const TONE_CLASS: Record<OverlayTone, string> = {
  neutral: 'bg-black/70',
  danger: 'bg-red-900/80',
  victory: 'bg-emerald-900/80',
};

/** Focuses the referenced element on mount so Enter works. */
export function useAutoFocus<T extends HTMLElement>(enabled = true) {
  const ref = useRef<T>(null);
  useEffect(() => {
    // Only focus if enabled is true
    if (enabled && ref.current) {
      ref.current.focus();
    }
  }, [enabled]);
  return ref;
}

export interface MenuOverlayProps {
  children: React.ReactNode;
  tone?: OverlayTone;
  zIndex?: number;
}

// Full-screen menu backdrop. Scrolls on its own so tall menus aren't clipped on phones;
// the children bring their own box styling.
export function MenuOverlay({
  children,
  tone = 'neutral',
  zIndex = 40,
}: MenuOverlayProps) {
  return (
    <div
      className={`absolute inset-0 ${TONE_CLASS[tone]} overflow-y-auto touch-auto`}
      style={{zIndex}}>
      <div className="min-h-full flex flex-col items-center p-4">
        <div className="m-auto w-full max-w-md flex flex-col items-center">
          {children}
        </div>
      </div>
    </div>
  );
}

// Sound effects synthesized with the Web Audio API (no audio files). Browsers block
// audio until the first tap, so the context unlocks itself on the first gesture.

interface Beat {
  ctx: AudioContext;
  out: GainNode;
  now: number;
}

class GameAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private sfxMaster: GainNode | null = null;
  private muted = false; // SFX muted
  private volume = 0.6; // master volume, 0..1


  // --- Context lifecycle -----------------------------------------------------

  /**
   * Lazily create the AudioContext + master gain on first use. Returns null when
   * Web Audio is unavailable (e.g. during SSR), in which case all play calls
   * become no-ops.
   */
  private ensure(): AudioContext | null {
    if (this.ctx) return this.ctx;
    if (typeof window === 'undefined') return null;

    const Ctor =
      window.AudioContext ||
      (window as unknown as {webkitAudioContext?: typeof AudioContext})
        .webkitAudioContext;
    if (!Ctor) {
      console.warn('[audio] Web Audio API not supported');
      return null;
    }

    this.ctx = new Ctor();
    this.master = this.ctx.createGain();
    this.sfxMaster = this.ctx.createGain();
    this.master.gain.setValueAtTime(this.volume, this.ctx.currentTime);
    this.sfxMaster.gain.setValueAtTime(
      this.muted ? 0 : 1,
      this.ctx.currentTime,
    );
    this.sfxMaster.connect(this.master);
    this.master.connect(this.ctx.destination);
    this.attachUnlock();
    return this.ctx;
  }

  /** Resume the context on the first user gesture (one-shot). */
  private attachUnlock() {
    if (typeof window === 'undefined') return;
    const unlock = () => {
      void this.ctx?.resume().catch(() => {});
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      window.removeEventListener('touchstart', unlock);
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    window.addEventListener('touchstart', unlock);
  }

  /** Manually resume the context — call from a click handler if needed. */
  resume() {
    const ctx = this.ensure();
    if (ctx && ctx.state === 'suspended') void ctx.resume().catch(() => {});
  }

  /** Prepare to play a one-shot. Returns null when muted or unavailable. */
  private begin(): Beat | null {
    const ctx = this.ensure();
    const out = this.sfxMaster;
    if (!ctx || !out || this.muted) return null;
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
    return {ctx, out, now: ctx.currentTime};
  }

  // --- Master controls -------------------------------------------------------

  /** Set master volume (0..1). Affects SFX. */
  setVolume(v: number) {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.master && this.ctx && !this.muted) {
      this.master.gain.setValueAtTime(this.volume, this.ctx.currentTime);
    }
  }

  /** Toggle global SFX mute. Returns the new muted state. */
  toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (this.sfxMaster && this.ctx) {
      this.sfxMaster.gain.setValueAtTime(muted ? 0 : 1, this.ctx.currentTime);
    }
  }

  getMuteState(): boolean {
    return this.muted;
  }

  // --- Synthesis helpers -----------------------------------------------------

  /** Schedule one enveloped oscillator. */
  private blip(
    b: Beat,
    at: number,
    o: {
      freq: number;
      freqTo?: number;
      dur: number;
      type?: OscillatorType;
      gain?: number;
      glide?: 'exp' | 'lin';
    },
  ) {
    const {ctx, out} = b;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();

    osc.type = o.type ?? 'square';
    osc.frequency.setValueAtTime(o.freq, at);
    if (o.freqTo !== undefined) {
      if ((o.glide ?? 'exp') === 'lin') {
        osc.frequency.linearRampToValueAtTime(o.freqTo, at + o.dur);
      } else {
        // Exponential ramps cannot target 0.
        osc.frequency.exponentialRampToValueAtTime(
          Math.max(1, o.freqTo),
          at + o.dur,
        );
      }
    }

    const peak = o.gain ?? 0.15;
    g.gain.setValueAtTime(peak, at);
    g.gain.exponentialRampToValueAtTime(0.0001, at + o.dur);

    osc.connect(g);
    g.connect(out);
    osc.start(at);
    osc.stop(at + o.dur + 0.02);
  }

  /** Schedule a filtered white-noise burst (impacts, explosions). */
  private noiseBurst(
    b: Beat,
    at: number,
    o: {dur: number; gain?: number; from?: number; to?: number},
  ) {
    const {ctx, out} = b;
    const len = Math.max(1, Math.floor(ctx.sampleRate * o.dur));
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

    const src = ctx.createBufferSource();
    src.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(o.from ?? 1000, at);
    filter.frequency.exponentialRampToValueAtTime(
      Math.max(1, o.to ?? 80),
      at + o.dur,
    );

    const g = ctx.createGain();
    g.gain.setValueAtTime(o.gain ?? 0.18, at);
    g.gain.exponentialRampToValueAtTime(0.0001, at + o.dur);

    src.connect(filter);
    filter.connect(g);
    g.connect(out);
    src.start(at);
    src.stop(at + o.dur);
  }

  /** Small random multiplier so rapid-fire sounds don't feel robotic. */
  private vary(amount = 0.05): number {
    return 1 + (Math.random() * 2 - 1) * amount;
  }

  // --- Sound effects ---------------------------------------------------------

  /** Generic one-shot tone — escape hatch for custom blips. */
  playTone(o: {
    type?: OscillatorType;
    freq: number;
    freqTo?: number;
    dur?: number;
    gain?: number;
  }) {
    const b = this.begin();
    if (!b) return;
    this.blip(b, b.now, {
      type: o.type,
      freq: o.freq,
      freqTo: o.freqTo,
      dur: o.dur ?? 0.15,
      gain: o.gain,
    });
  }

  playCrispClick() {
    const b = this.begin();
    if (!b) return;
    const v = this.vary();
    this.blip(b, b.now, { type: 'sine', freq: 1200 * v, dur: 0.015, gain: 0.1 });
  }

  playHoverMicroTone() {
    const b = this.begin();
    if (!b) return;
    const v = this.vary(0.02);
    this.blip(b, b.now, { type: 'sine', freq: 880 * v, dur: 0.03, gain: 0.05 });
  }

  playConfirmSelect() {
    const b = this.begin();
    if (!b) return;
    const v = this.vary();
    this.blip(b, b.now, { type: 'sine', freq: 523.25 * v, dur: 0.1, gain: 0.08 });
    this.blip(b, b.now + 0.08, { type: 'sine', freq: 783.99 * v, dur: 0.15, gain: 0.1 });
  }

  playErrorBuzz() {
    const b = this.begin();
    if (!b) return;
    const v = this.vary();
    this.blip(b, b.now, { type: 'sawtooth', freq: 150 * v, dur: 0.2, gain: 0.08 });
    this.blip(b, b.now, { type: 'sawtooth', freq: 159 * v, dur: 0.2, gain: 0.08 });
  }

  playCoinPickup() {
    const b = this.begin();
    if (!b) return;
    const v = this.vary();
    this.blip(b, b.now, { type: 'square', freq: 987.77 * v, dur: 0.1, gain: 0.08 });
    this.blip(b, b.now + 0.08, { type: 'square', freq: 1318.51 * v, dur: 0.2, gain: 0.08 });
  }

  playPowerupChime() {
    const b = this.begin();
    if (!b) return;
    const v = this.vary();
    const notes = [523.25, 659.25, 783.99, 1046.50, 1318.51];
    notes.forEach((freq, i) => {
      this.blip(b, b.now + i * 0.06, { type: 'sine', freq: freq * v, dur: 0.15, gain: 0.06 });
    });
  }

  playVictoryFanfare() {
    const b = this.begin();
    if (!b) return;
    const v = this.vary();
    const notes = [261.63, 329.63, 392.00, 523.25];
    notes.forEach((freq, i) => {
      this.blip(b, b.now + i * 0.1, { type: 'sawtooth', freq: freq * v, dur: 0.4, gain: 0.06 });
      this.blip(b, b.now + i * 0.1, { type: 'sine', freq: freq * v, dur: 0.4, gain: 0.04 });
    });
    const chordTime = notes.length * 0.1;
    notes.forEach((freq) => {
      this.blip(b, b.now + chordTime, { type: 'triangle', freq: freq * v, dur: 0.8, gain: 0.06 });
    });
  }

  playDefeatMotif() {
    const b = this.begin();
    if (!b) return;
    const v = this.vary();
    const notes = [311.13, 261.63, 246.94, 196.00];
    notes.forEach((freq, i) => {
      this.blip(b, b.now + i * 0.15, { type: 'sawtooth', freq: freq * v, dur: 0.3, gain: 0.08 });
      this.blip(b, b.now + i * 0.15, { type: 'sine', freq: freq * 0.5 * v, dur: 0.35, gain: 0.06 });
    });
  }

  /**
   * Each seat's own buzz-in sound, so listeners can tell who buzzed without seeing the screen.
   * P1 rings a bell, P2 honks a horn, P3 (or Stats Riley) chirps and Coach Dave blows a whistle.
   */
  playBuzzIn(seat: 'player' | 'player2' | 'analyst' | 'coach') {
    const b = this.begin();
    if (!b) return;
    if (seat === 'player') {
      this.blip(b, b.now, { type: 'square', freq: 1046.5, dur: 0.12, gain: 0.09 });
      this.blip(b, b.now + 0.1, { type: 'square', freq: 1568, dur: 0.3, gain: 0.08 });
      this.blip(b, b.now + 0.1, { type: 'sine', freq: 3136, dur: 0.3, gain: 0.03 });
    } else if (seat === 'player2') {
      this.blip(b, b.now, { type: 'sawtooth', freq: 233, freqTo: 220, dur: 0.42, gain: 0.09 });
      this.blip(b, b.now, { type: 'sawtooth', freq: 294, freqTo: 277, dur: 0.42, gain: 0.07 });
    } else if (seat === 'analyst') {
      [1400, 1760, 2100].forEach((freq, i) => {
        this.blip(b, b.now + i * 0.08, { type: 'triangle', freq, freqTo: freq * 1.15, dur: 0.07, gain: 0.1 });
      });
    } else {
      for (let i = 0; i < 6; i++) {
        this.blip(b, b.now + i * 0.05, { type: 'sine', freq: i % 2 ? 2300 : 2050, dur: 0.05, gain: 0.08 });
      }
    }
  }

  /** Tile picked: a quick rising whoosh as the clue flies out of the board. */
  playTilePick() {
    const b = this.begin();
    if (!b) return;
    this.noiseBurst(b, b.now, { dur: 0.28, gain: 0.07, from: 600, to: 5000 });
    this.blip(b, b.now, { type: 'sine', freq: 330, freqTo: 990, dur: 0.22, gain: 0.05 });
  }

  /** One soft clock tick for the last seconds of an answer timer. */
  playTick(urgent = false) {
    const b = this.begin();
    if (!b) return;
    this.blip(b, b.now, { type: 'square', freq: urgent ? 1500 : 1100, dur: 0.035, gain: 0.05 });
  }

  /** Daily Double sting: a falling laser then a bright three-note hit. */
  playDailyDouble() {
    const b = this.begin();
    if (!b) return;
    this.blip(b, b.now, { type: 'sawtooth', freq: 1800, freqTo: 220, dur: 0.35, gain: 0.05 });
    [523.25, 659.25, 1046.5].forEach((freq, i) => {
      this.blip(b, b.now + 0.32 + i * 0.09, { type: 'square', freq, dur: 0.28, gain: 0.06 });
      this.blip(b, b.now + 0.32 + i * 0.09, { type: 'triangle', freq: freq * 2, dur: 0.28, gain: 0.03 });
    });
  }

  /** Stadium crowd roar for a pick-six or a big win: rising filtered noise plus an air horn. */
  playCrowdCheer() {
    const b = this.begin();
    if (!b) return;
    this.noiseBurst(b, b.now, { dur: 1.6, gain: 0.12, from: 700, to: 2600 });
    this.noiseBurst(b, b.now + 0.15, { dur: 1.3, gain: 0.08, from: 1800, to: 900 });
    this.blip(b, b.now + 0.05, { type: 'sawtooth', freq: 311, dur: 0.6, gain: 0.05 });
    this.blip(b, b.now + 0.05, { type: 'sawtooth', freq: 392, dur: 0.6, gain: 0.04 });
  }

  /** Crowd groan after a miss on a top-dollar tile: a falling low murmur. */
  playGroan() {
    const b = this.begin();
    if (!b) return;
    this.noiseBurst(b, b.now, { dur: 0.9, gain: 0.08, from: 500, to: 120 });
    this.blip(b, b.now, { type: 'sawtooth', freq: 220, freqTo: 110, dur: 0.8, gain: 0.04, glide: 'lin' });
  }

  /** Snare drum roll that builds, for the Final Showdown reveal. */
  playDrumRoll(seconds = 1.4) {
    const b = this.begin();
    if (!b) return;
    const hits = Math.round(seconds / 0.045);
    for (let i = 0; i < hits; i++) {
      this.noiseBurst(b, b.now + i * 0.045, { dur: 0.06, gain: 0.02 + (0.06 * i) / hits, from: 4000, to: 1500 });
    }
    this.noiseBurst(b, b.now + hits * 0.045, { dur: 0.5, gain: 0.12, from: 5000, to: 800 });
  }

  playLevelUpStinger() {
    const b = this.begin();
    if (!b) return;
    const v = this.vary();
    const notes = [261.63, 329.63, 392.00, 523.25, 659.25, 783.99, 1046.50];
    notes.forEach((freq, i) => {
      this.blip(b, b.now + i * 0.07, { type: 'sine', freq: freq * v, dur: 0.25, gain: 0.06 });
    });
    const tailTime = notes.length * 0.07;
    this.noiseBurst(b, b.now + tailTime, { dur: 0.8, gain: 0.05, from: 3000, to: 6000 });
    for (let i = 0; i < 5; i++) {
      this.blip(b, b.now + tailTime + i * 0.1, {
        type: 'sine',
        freq: (2000 + i * 500) * this.vary(0.1),
        dur: 0.2,
        gain: 0.03
      });
    }
  }
}

/** Shared singleton — import and use anywhere. */
export const gameAudio = new GameAudio();


export type GamePhase = 'START' | 'PLAYING' | 'PAUSED' | 'GAME_OVER' | 'VICTORY';

export interface GameState {
  status: GamePhase;
  score: number;
  level: number;
}
