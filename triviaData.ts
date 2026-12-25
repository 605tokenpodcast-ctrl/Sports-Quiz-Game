/**
 * Game sessions (boards and the Final Showdown question), answer options, and answer
 * checking for typed and spoken answers.
 *
 * Within one game no question, category or answer repeats.
 */

export * from './triviaEngine';
import {
  BOARD_LAYOUTS,
  GameLength,
  generateBoardForRound,
  dealColumnAhead,
  dealHostColumn,
  generateSmartDistractors,
  getActiveCategories,
  getChampionshipFinalClues,
  clueOverlaps,
  markClueUsed,
  getSeenQuestionsCount,
  isRecentlySeen,
  isAboutRecentPerson,
  freshFirst,
  getHeldBackCount,
  markQuestionsSeen,
  gameRandom,
  resetSeenQuestions,
  getTotalAvailableQuestionCount,
  getTotalCategoryCount,
  normalizeAnswer,
  sanitizeAnswerChoice,
  sanitizeQuestionClue,
  QuestionClue,
  TriviaCategory,
  categoryFamily,
  isNameSuffix,
  tagWithBank,
} from './triviaEngine';
import {seededRandom} from './utils/episode';

// Hand-written Final Showdown questions. Hard questions from the main bank join them at game time.
const RAW_FINAL_SHOWDOWN_QUESTIONS: QuestionClue[] = [
  {
    id: 'final_nfl_immortal_1',
    category: 'CHAMPIONSHIP IMMORTALS',
    value: 0,
    clue: 'He is the only quarterback in NFL history to win 7 Super Bowl Championships and claim 5 Super Bowl MVP awards across two different franchises.',
    correctAnswer: 'Tom Brady',
    distractors: ['Peyton Manning', 'Joe Montana', 'Kurt Warner', 'Brett Favre', 'Drew Brees', 'Patrick Mahomes', 'Eli Manning'],
    aliases: ['brady', 'tom brady', 'tb12', 'thomas brady'],
    sport: 'NFL',
    difficulty: 5,
  },
  {
    id: 'final_nfl_unbeaten_7',
    category: 'PERFECT SEASONS',
    value: 0,
    clue: 'Under Hall of Fame head coach Don Shula, which 1972 NFL team achieved the only perfect, undefeated and untied season in modern NFL history, finishing 17-0 with a Super Bowl VII victory?',
    correctAnswer: 'Miami Dolphins',
    distractors: ['New England Patriots', 'Chicago Bears', 'Pittsburgh Steelers', 'Green Bay Packers', 'Dallas Cowboys', 'San Francisco 49ers', 'Baltimore Colts'],
    aliases: ['dolphins', 'miami dolphins', '72 dolphins', '1972 miami dolphins'],
    sport: 'NFL',
    difficulty: 5,
  },
  {
    id: 'final_nfl_music_city',
    category: 'FAMOUS FINISHES',
    value: 0,
    clue: "In the January 2000 Wild Card round, the Tennessee Titans won the \"Music City Miracle\" on a kickoff-return lateral against this team.",
    correctAnswer: 'Buffalo Bills',
    distractors: ["Jacksonville Jaguars", "Indianapolis Colts", "Miami Dolphins", "Baltimore Ravens", "Pittsburgh Steelers", "New York Jets", "Kansas City Chiefs"],
    aliases: ["bills", "buffalo", "buffalo bills"],
    sport: 'NFL',
    difficulty: 5,
  },
  {
    id: 'final_nfl_immaculate',
    category: 'FAMOUS FINISHES',
    value: 0,
    clue: "This Steelers rookie running back scooped up a deflected pass and ran it in for the \"Immaculate Reception\" against the Raiders in 1972.",
    correctAnswer: 'Franco Harris',
    distractors: ["Rocky Bleier", "Lynn Swann", "John Stallworth", "Terry Bradshaw", "Jack Lambert", "Mike Webster", "Frenchy Fuqua"],
    aliases: ["franco harris", "harris", "franco"],
    sport: 'NFL',
    difficulty: 5,
  },
  {
    id: 'final_nfl_helmet_catch',
    category: 'FAMOUS FINISHES',
    value: 0,
    clue: "In Super Bowl XLII, this Giants receiver pinned an Eli Manning pass against his helmet to keep the game-winning drive alive.",
    correctAnswer: 'David Tyree',
    distractors: ["Plaxico Burress", "Amani Toomer", "Steve Smith", "Kevin Boss", "Jeremy Shockey", "Mario Manningham", "Brandon Jacobs"],
    aliases: ["david tyree", "tyree"],
    sport: 'NFL',
    difficulty: 5,
  },
  {
    id: 'final_nfl_the_catch',
    category: 'FAMOUS FINISHES',
    value: 0,
    clue: "Joe Montana's pass to this receiver in the 1981 NFC Championship Game became known simply as \"The Catch.\"",
    correctAnswer: 'Dwight Clark',
    distractors: ["Jerry Rice", "Freddie Solomon", "Roger Craig", "John Taylor", "Russ Francis", "Earl Cooper", "Ronnie Lott"],
    aliases: ["dwight clark", "clark"],
    sport: 'NFL',
    difficulty: 5,
  },
  {
    id: 'final_nfl_minneapolis',
    category: 'FAMOUS FINISHES',
    value: 0,
    clue: "This Vikings receiver caught the last-play, 61-yard \"Minneapolis Miracle\" touchdown to beat the Saints in the January 2018 playoffs.",
    correctAnswer: 'Stefon Diggs',
    distractors: ["Adam Thielen", "Kyle Rudolph", "Jarius Wright", "Laquon Treadwell", "Cordarrelle Patterson", "Jerick McKinnon", "Latavius Murray"],
    aliases: ["stefon diggs", "diggs"],
    sport: 'NFL',
    difficulty: 5,
  },
  {
    id: 'final_nfl_philly_special',
    category: 'FAMOUS FINISHES',
    value: 0,
    clue: "On the \"Philly Special\" trick play in Super Bowl LII, this Eagles quarterback caught a touchdown pass.",
    correctAnswer: 'Nick Foles',
    distractors: ["Carson Wentz", "Nate Sudfeld", "Jalen Hurts", "Michael Vick", "Donovan McNabb", "Sam Bradford", "Mark Sanchez"],
    aliases: ["nick foles", "foles"],
    sport: 'NFL',
    difficulty: 5,
  },
  {
    id: 'final_nfl_28_3',
    category: 'EPIC COLLAPSES',
    value: 0,
    clue: "This team led the Patriots 28-3 in the third quarter of Super Bowl LI and lost in overtime.",
    correctAnswer: 'Atlanta Falcons',
    distractors: ["Seattle Seahawks", "Carolina Panthers", "Los Angeles Rams", "Philadelphia Eagles", "New York Giants", "Kansas City Chiefs", "San Francisco 49ers"],
    aliases: ["falcons", "atlanta", "atlanta falcons"],
    sport: 'NFL',
    difficulty: 5,
  },
  {
    id: 'final_nfl_home_sb',
    category: 'SUPER BOWL FIRSTS',
    value: 0,
    clue: "After the 2020 season, this team became the first to win a Super Bowl in its own home stadium.",
    correctAnswer: 'Tampa Bay Buccaneers',
    distractors: ["Los Angeles Rams", "Kansas City Chiefs", "Miami Dolphins", "New Orleans Saints", "Green Bay Packers", "San Francisco 49ers", "Houston Texans"],
    aliases: ["buccaneers", "bucs", "tampa bay", "tampa bay buccaneers"],
    sport: 'NFL',
    difficulty: 5,
  },
  {
    id: 'final_nfl_0_16',
    category: 'FEAST OR FAMINE',
    value: 0,
    clue: "In 2008, this team became the first in NFL history to finish a season 0-16.",
    correctAnswer: 'Detroit Lions',
    distractors: ["Cleveland Browns", "St. Louis Rams", "Oakland Raiders", "Kansas City Chiefs", "Miami Dolphins", "Houston Texans", "Cincinnati Bengals"],
    aliases: ["lions", "detroit", "detroit lions"],
    sport: 'NFL',
    difficulty: 5,
  },
  {
    id: 'final_nfl_shula',
    category: 'SIDELINE LEGENDS',
    value: 0,
    clue: "With 347 wins including the playoffs, this coach holds the NFL record for career victories.",
    correctAnswer: 'Don Shula',
    distractors: ["Bill Belichick", "George Halas", "Tom Landry", "Curly Lambeau", "Andy Reid", "Paul Brown", "Chuck Noll"],
    aliases: ["don shula", "shula"],
    sport: 'NFL',
    difficulty: 5,
  },
  {
    id: 'final_nfl_pass_td',
    category: 'CHAMPIONSHIP IMMORTALS',
    value: 0,
    clue: "This quarterback retired with 649 regular-season touchdown passes, the most in NFL history.",
    correctAnswer: 'Tom Brady',
    distractors: ["Drew Brees", "Peyton Manning", "Brett Favre", "Aaron Rodgers", "Philip Rivers", "Dan Marino", "Ben Roethlisberger"],
    aliases: ["tom brady", "brady"],
    sport: 'NFL',
    difficulty: 5,
  },
  {
    id: 'final_nfl_guarantee',
    category: 'SUPER BOWL FIRSTS',
    value: 0,
    clue: "Before Super Bowl III, this Jets quarterback guaranteed a win over the heavily favored Baltimore Colts.",
    correctAnswer: 'Joe Namath',
    distractors: ["Johnny Unitas", "Earl Morrall", "Len Dawson", "Bart Starr", "Daryle Lamonica", "Fran Tarkenton", "Bob Griese"],
    aliases: ["joe namath", "namath", "broadway joe"],
    sport: 'NFL',
    difficulty: 5,
  },
];

export const FINAL_SHOWDOWN_QUESTIONS: QuestionClue[] = RAW_FINAL_SHOWDOWN_QUESTIONS.map((q) => ({
  ...q,
  clue: sanitizeQuestionClue(q.clue),
}));
// Tagged with the bank's clues (who and what each is about), so a Final never gives a board clue away or the other way round.
tagWithBank(FINAL_SHOWDOWN_QUESTIONS);

/**
 * Each board gets one current column, so an episode has fresh talking points after the Tuesday
 * question refresh: this week's games in Round 1, the season so far in Round 2. It sits out while
 * the group has seen too much of it lately (see generateBoardForRound).
 */
export const CURRENT_CATEGORY_IDS = {ROUND_1: 'nfl_this_week', ROUND_2: 'nfl_this_season'} as const;

/**
 * The Daily Drive's five clues for a day: one each at levels 1 to 5, from five different
 * columns, never about the same person twice. The same day gives the same five on every
 * device with the same week's questions. The host's own column is left out (only this device
 * has it), and the current columns too, since they change on Tuesday mid-week.
 */
export function dailyDriveClues(day: string): QuestionClue[] {
  const random = seededRandom(`daily-drive|${day}`);
  const skip = new Set<string>([...Object.values(CURRENT_CATEGORY_IDS), 'nfl_custom_column', 'nfl_waiver_wire']);
  const cats = getActiveCategories()
    .filter((c) => !skip.has(c.id))
    .sort((a, b) => a.id.localeCompare(b.id));
  // Shuffle the columns with the day's numbers.
  for (let i = cats.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [cats[i], cats[j]] = [cats[j], cats[i]];
  }
  const used = new Set<string>();
  const usedFamilies = new Set<string>();
  const out: QuestionClue[] = [];
  for (let level = 1; level <= 5; level++) {
    for (const cat of cats) {
      if (usedFamilies.has(categoryFamily(cat.id))) continue;
      const pool = cat.clues
        .filter((q) => q.difficulty === level && !clueOverlaps(q, used))
        .sort((a, b) => a.id.localeCompare(b.id));
      if (!pool.length) continue;
      const q = pool[Math.floor(random() * pool.length)];
      out.push({...q, value: level * 200});
      markClueUsed(q, used);
      usedFamilies.add(categoryFamily(cat.id));
      break;
    }
  }
  return out;
}

/**
 * Go for two: a harder follow-up to a clue just answered. First choice is another clue about
 * the same person (named in it, but not its answer, since that was just revealed); otherwise a
 * clue from the same column. At least as hard, and nothing on the boards or already played.
 */
export function goForTwoClue(clue: QuestionClue, avoid: QuestionClue[], random: () => number = Math.random): QuestionClue | null {
  const answer = normalizeAnswer(clue.correctAnswer);
  const avoidIds = new Set(avoid.map((q) => q.id));
  const avoidAnswers = new Set(avoid.map((q) => normalizeAnswer(q.correctAnswer)));
  const about = new Set([answer, ...(clue.subjects ?? [])]);
  const ok = (q: QuestionClue) =>
    q.id !== clue.id && !avoidIds.has(q.id) && !q.hints?.length && q.difficulty >= clue.difficulty &&
    normalizeAnswer(q.correctAnswer) !== answer && !avoidAnswers.has(normalizeAnswer(q.correctAnswer));
  const cats = getActiveCategories().filter((c) => c.id !== 'nfl_custom_column');
  let pool = cats.flatMap((c) => c.clues).filter((q) => ok(q) && (q.subjects ?? []).some((s) => about.has(s)));
  if (!pool.length) pool = (cats.find((c) => c.id === clue.categoryId)?.clues ?? []).filter(ok);
  if (!pool.length) return null;
  const q = pool[Math.floor(random() * pool.length)];
  return {...q, isBonusWager: false};
}

/** How often the Final is a hand-written one while the group has some it hasn't seen lately. */
const HAND_WRITTEN_FINAL_SHARE = 0.65;

/**
 * Pick a fresh Final Showdown clue that hasn't been used in the current session or recently seen,
 * and whose answer has NOT been used anywhere in this game session.
 */
export function getFreshFinalShowdownClue(
  usedQuestionIds: Set<string>,
  usedAnswers: Set<string>
): QuestionClue {
  // Hand-written finals plus the bank clues that are fit for one (see getChampionshipFinalClues).
  const byId = new Map<string, QuestionClue>();
  for (const q of [...FINAL_SHOWDOWN_QUESTIONS, ...getChampionshipFinalClues()]) {
    if (q.sport !== 'NFL') continue;
    byId.set(q.id, q);
  }
  const finalPool = byId.size > 0 ? [...byId.values()] : FINAL_SHOWDOWN_QUESTIONS;

  // Strict check: Question ID not in session, AND normalized answer not in usedAnswers
  // Not used this game, and not about anyone already asked about.
  const candidates = finalPool.filter((q) => !usedQuestionIds.has(q.id) && !clueOverlaps(q, usedAnswers) && !isRecentlySeen(q.id));
  // Everything recently seen: take the one the group saw longest ago.
  const fallbackCandidates = freshFirst(finalPool.filter((q) => !usedQuestionIds.has(q.id) && !clueOverlaps(q, usedAnswers))).slice(0, 1);

  // The hand-written Finals are the best ones, so they come up about two times in three
  // while the group still has some it hasn't seen recently.
  const freshHandWritten = candidates.filter((q) => q.id.startsWith('final_'));
  // A Final about someone the group met in the last few weeks waits, while another one fits.
  const aboutNewPeople = candidates.filter((q) => !isAboutRecentPerson(q));
  if (aboutNewPeople.length > 0) candidates.splice(0, candidates.length, ...aboutNewPeople);
  // That goes for the hand-written ones too, but they still come first when all of them have to wait.
  const handWrittenNewPeople = freshHandWritten.filter((q) => !isAboutRecentPerson(q));
  const handWritten = handWrittenNewPeople.length > 0 ? handWrittenNewPeople : freshHandWritten;
  const pool =
    handWritten.length > 0 && gameRandom() < HAND_WRITTEN_FINAL_SHARE
      ? handWritten
      : candidates.length > 0
      ? candidates
      : fallbackCandidates.length > 0
      ? fallbackCandidates
      : finalPool;

  const picked = pool[Math.floor(gameRandom() * pool.length)];

  usedQuestionIds.add(picked.id);
  markClueUsed(picked, usedAnswers);
  return picked;
}

/**
 * Creates a complete game session with strict 100% deduplication:
 * - Full game: 6 categories x 5 clues per round (61 questions with the Final Showdown)
 * - Short game: 5 categories x 3 clues per round (31 questions with the Final Showdown)
 * - Round 2 categories never repeat Round 1's, and no answer repeats anywhere in the game.
 */
export function createFullGameSession(
  difficulty: 'EASY' | 'MEDIUM' | 'HARD' | 'EXPERT' = 'MEDIUM',
  gameLength: GameLength = 'FULL',
  /** Extra columns per round for the category draft, struck before the round starts. */
  extraColumns = 0
): {
  round1Board: TriviaCategory[];
  round2Board: TriviaCategory[];
  finalClue: QuestionClue;
  usedCategoryIds: Set<string>;
  usedQuestionIds: Set<string>;
  usedAnswers: Set<string>;
} {
  // Session tracking sets (reset every fresh game)
  const usedCategoryIds = new Set<string>();
  const usedQuestionIds = new Set<string>();
  const usedAnswers = new Set<string>();

  const categoryCount = BOARD_LAYOUTS[gameLength].categories + extraColumns;
  // The board doesn't depend on the AI difficulty: tile values set each clue's difficulty.
  void difficulty;

  // The host's own column always makes Round 1, so it is dealt before anything can use up its answers.
  const hostColumn = dealHostColumn(usedCategoryIds, usedQuestionIds, usedAnswers, gameLength);

  // Round 2's current column (the season so far) is small and about the same stars as the rest
  // of the game, so its ladder is dealt first. Round 1 then keeps clear of those answers and
  // people, and of no others.
  const seasonColumn = dealColumnAhead('ROUND_2', CURRENT_CATEGORY_IDS.ROUND_2, usedCategoryIds, usedQuestionIds, usedAnswers, gameLength);

  // Round 1
  const round1Board = generateBoardForRound('ROUND_1', categoryCount, usedCategoryIds, usedQuestionIds, usedAnswers, gameLength, CURRENT_CATEGORY_IDS.ROUND_1, {
    dealtFirst: hostColumn ? [hostColumn] : [],
    lastResort: [CURRENT_CATEGORY_IDS.ROUND_2],
  });

  // Round 2 (DIFFERENT categories from Round 1), around the column dealt first
  const round2Board = generateBoardForRound('ROUND_2', categoryCount, usedCategoryIds, usedQuestionIds, usedAnswers, gameLength, undefined, {
    dealtFirst: seasonColumn ? [seasonColumn] : [],
    lastResort: Object.values(CURRENT_CATEGORY_IDS),
  });

  // Final Showdown Clue (1 unique question with unique answer)
  const finalClue = getFreshFinalShowdownClue(usedQuestionIds, usedAnswers);

  return {
    round1Board,
    round2Board,
    finalClue,
    usedCategoryIds,
    usedQuestionIds,
    usedAnswers,
  };
}

/**
 * Builds the exact options list (4 choices or 8 choices) for any question clue.
 * Guarantees every option is sanitized and uniform without parenthetical giveaways.
 */
export function buildQuestionOptions(clue: QuestionClue, mode: 'STANDARD' | 'HARD' | 'EXPERT'): string[] {
  if (mode === 'EXPERT') return [];

  const neededDistractorCount = mode === 'HARD' ? 7 : 3;
  const smartDistractors = generateSmartDistractors(
    clue.correctAnswer,
    clue.sport,
    clue.category,
    clue.distractors,
    clue.clue,
    clue.kind
  );

  const cleanCorrect = sanitizeAnswerChoice(clue.correctAnswer);
  const pickedDistractors = smartDistractors
    .map(sanitizeAnswerChoice)
    .filter((d) => normalizeAnswer(d) !== normalizeAnswer(cleanCorrect))
    .slice(0, neededDistractorCount);

  const optionsPool = [cleanCorrect, ...pickedDistractors];

  for (let i = optionsPool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [optionsPool[i], optionsPool[j]] = [optionsPool[j], optionsPool[i]];
  }

  return optionsPool;
}

// Judging typed and spoken answers lives in judging.ts.
export {checkTypedAnswer, matchSpokenOption, pickSpokenTypedAnswer, wrongChoicesThatAreRight, SAME_FIRST_NAMES} from './judging';
