// Category draft: a round dealt with extra columns opens with the players striking columns in
// turn until a normal board is left. These are the plain rules, so they can be tested alone
// (the controller holds the state and the timers).
import type {TriviaCategory} from '../triviaData';
import {draftTurn, type CategoryDraftState, type ContestantId} from './types';

/** The column a player's Google Sheet adds. It always stays on the board, so it is never struck. */
export const CUSTOM_COLUMN_ID = 'nfl_custom_column';

/** True while a round still has more columns than it keeps, so its draft has not run yet. */
export const needsDraft = (boardLength: number, keep: number): boolean => keep > 0 && boardLength > keep;

/** How many Daily Doubles a drafted round gets once the draft is over. */
export const draftDailyDoubles = (round: CategoryDraftState['round'], fullGame: boolean): number => (round === 'ROUND_1' ? 1 : fullGame ? 2 : 1);

/** A new draft for a round whose board has `boardLength` columns of which `keep` stay. Lowest score strikes first. */
export function startDraft(
  round: CategoryDraftState['round'],
  boardLength: number,
  keep: number,
  players: ContestantId[],
  scores: Record<ContestantId, {score: number}>
): CategoryDraftState {
  const order = [...players].sort((a, b) => scores[a].score - scores[b].score);
  return {round, struck: [], strikes: boardLength - keep, order, turn: 0};
}

/** The columns a player can still strike. */
export const openColumns = (d: CategoryDraftState, board: TriviaCategory[]): TriviaCategory[] =>
  board.filter((c) => !d.struck.includes(c.id) && c.id !== CUSTOM_COLUMN_ID);

export type StrikeResult =
  | {kind: 'ignored'} // not this player's turn, already struck, not on the board, or the custom column
  | {kind: 'next'; draft: CategoryDraftState}
  | {kind: 'done'; kept: TriviaCategory[]}; // the board that is left, with every Daily Double cleared

/** Applies one strike. When it is the last one, `kept` is the board to play, without its Daily Doubles. */
export function strikeColumn(d: CategoryDraftState, categoryId: string, board: TriviaCategory[], seat: ContestantId): StrikeResult {
  if (draftTurn(d) !== seat || d.struck.includes(categoryId) || categoryId === CUSTOM_COLUMN_ID) return {kind: 'ignored'};
  if (!board.some((c) => c.id === categoryId)) return {kind: 'ignored'};
  const struck = [...d.struck, categoryId];
  if (struck.length < d.strikes) return {kind: 'next', draft: {...d, struck, turn: d.turn + 1}};
  const kept = board.filter((c) => !struck.includes(c.id)).map((c) => ({...c, clues: c.clues.map((q) => ({...q, isBonusWager: false}))}));
  return {kind: 'done', kept};
}
