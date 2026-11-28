// What the host voice says: the lines read aloud for clues, the Final Showdown and the category reveal.
import type {QuestionClue} from '../triviaData';
import {spokenMoney, type SpeechPart} from '../utils/speech';
import type {Contestant, RoundType} from './types';

/** What the host voice says as a player's Final Showdown result is revealed. */
export const finalRevealLine = (c: Contestant) =>
  `${c.name} wrote ${c.finalAnswer && c.finalAnswer !== '(No Answer)' ? c.finalAnswer : 'nothing'}. ${
    c.finalCorrect ? "That's right!" : 'Sorry, no.'
  } The wager: ${c.wager.toLocaleString('en-US')} dollars, for a total of ${c.score.toLocaleString('en-US')}.`;

/** What the host voice says for each column in a round's category reveal (the first line opens the round). */
export const categoryIntroLines = (round: RoundType, board: {title: string; description?: string}[]): string[] =>
  board.map((cat, i) => {
    const opener =
      i > 0 ? '' : round === 'ROUND_1' ? "Here are today's categories. " : 'Round 2, where the values double! Your categories. ';
    const about = cat.description ? ` ${cat.description}` : '';
    return `${opener}${cat.title}.${about}`;
  });

export const spokenClue = (clue: QuestionClue, text = clue.clue): SpeechPart[] => [
  {text: `${clue.category}, for ${spokenMoney(clue.value)}!`, hype: true},
  text,
];
export const spokenFinal = (clue: QuestionClue): SpeechPart[] => [
  {text: `Final Showdown! The category: ${clue.category}.`, hype: true},
  clue.clue,
];
export const partsText = (parts: SpeechPart[]) => parts.map((p) => (typeof p === 'string' ? p : p.text)).join(' ');
