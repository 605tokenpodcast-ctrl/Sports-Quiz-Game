// What the two AI players say during a game: a short line when they get one right, miss, see a
// person miss, or take the lead. Shown in a speech bubble, and read aloud with the answer.
import type {ContestantId} from './types';

export type TalkEvent = 'right' | 'wrong' | 'rival_wrong' | 'lead';
export interface Talk {
  who: ContestantId;
  name: string;
  text: string;
  at: number;
}

const LINES: Record<'coach' | 'analyst', Record<TalkEvent, string[]>> = {
  coach: {
    right: ['Easy money.', 'That one was in my playbook.', 'Fundamentals win games.', 'Film study pays off.', 'Next play!', 'Old school, baby.'],
    wrong: ['I want that one back.', 'We will clean that up in practice.', 'Bad snap on my end.', 'Fumbled it.', 'That is on me.'],
    rival_wrong: ['Run it back, rookie.', 'You have got to want it more.', 'That is a fifteen-yard penalty.', 'Somebody hit the film room.', 'Come on, that was a gimme.'],
    lead: ['Check the scoreboard, folks.', 'Put me in the Hall of Fame.', 'This is my house now.'],
  },
  analyst: {
    right: ['The numbers never lie.', 'My model had that at 97 percent.', 'Next Gen Stats, baby.', 'Pure analytics.', 'Expected points: added.'],
    wrong: ['Statistical outlier.', 'My data was out of date.', 'Small sample size.', 'That is a rounding error.', 'Recalculating.'],
    rival_wrong: ['My spreadsheet saw that coming.', 'Negative expected points there.', 'That miss is going in my report.', 'Win probability just dropped.'],
    lead: ['Taking the lead. As projected.', 'Win probability: climbing.', 'Analytics are taking over.'],
  },
};

/** How often each kind of moment gets a line (a lead change always does). */
const CHANCE: Record<TalkEvent, number> = {right: 0.5, wrong: 0.4, rival_wrong: 0.35, lead: 1};
/** At most one line this often, so the AI players don't talk over the game. */
export const TALK_GAP_MS = 7000;

/**
 * The line an AI player says, or null when it stays quiet this time. `speaker` must be an AI seat.
 * `random` can be swapped in tests.
 */
export function pickTalk(speaker: 'coach' | 'analyst', event: TalkEvent, random: () => number = Math.random): string | null {
  if (random() >= CHANCE[event]) return null;
  const lines = LINES[speaker][event];
  return lines[Math.floor(random() * lines.length)] ?? null;
}

/** The AI player who leads now but didn't before, if any. */
export function newAiLeader(before: Record<string, number>, after: Record<string, number>, aiSeats: ContestantId[]): ContestantId | null {
  const leader = (s: Record<string, number>) => {
    const ids = Object.keys(s);
    const top = Math.max(...ids.map((id) => s[id]));
    const at = ids.filter((id) => s[id] === top);
    return at.length === 1 && top > 0 ? at[0] : null;
  };
  const was = leader(before);
  const now = leader(after);
  return now && now !== was && aiSeats.includes(now as ContestantId) ? (now as ContestantId) : null;
}
