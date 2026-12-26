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
  keepAnswersOutOfChoices,
  withoutAnswersOf,
  choiceKey,
  kindOfClue,
  shuffleWith,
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
import {flaggedIds} from './utils/badQuestions';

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
  {
    id: 'final_nfl_vinatieri',
    category: 'CLUTCH KICKS',
    value: 0,
    clue: 'In one postseason, this kicker forced overtime against the Raiders in a snowstorm, then beat the Rams on the last play of the Super Bowl.',
    correctAnswer: 'Adam Vinatieri',
    distractors: ['David Akers', 'Jeff Wilkins', 'Jason Elam', 'Martin Gramatica', 'Sebastian Janikowski', 'Matt Stover', 'Morten Andersen'],
    aliases: ['vinatieri', 'adam vinatieri'],
    sport: 'NFL',
    difficulty: 5,
    kind: 'person',
  },
  {
    id: 'final_nfl_hc_nyj',
    category: 'SIDELINE LEGENDS',
    value: 0,
    clue: 'In January 2000 he quit the Jets with a handwritten note saying he resigned as "HC of the NYJ." He then won six Super Bowls for a division rival.',
    correctAnswer: 'Bill Belichick',
    distractors: ['Bill Parcells', 'Pete Carroll', 'Al Groh', 'Herm Edwards', 'Rex Ryan', 'Eric Mangini', 'Tony Dungy'],
    aliases: ['belichick', 'bill belichick'],
    sport: 'NFL',
    difficulty: 5,
    kind: 'person',
  },
  {
    id: 'final_nfl_grocery',
    category: 'RAGS TO RICHES',
    value: 0,
    clue: 'This quarterback went from stocking shelves at an Iowa grocery store to being named Super Bowl MVP.',
    correctAnswer: 'Kurt Warner',
    distractors: ['Brad Johnson', 'Trent Green', 'Jake Delhomme', 'Marc Bulger', 'Jeff Garcia', 'Rich Gannon', 'Tommy Maddox'],
    aliases: ['warner', 'kurt warner'],
    sport: 'NFL',
    difficulty: 5,
    kind: 'person',
  },
  {
    id: 'final_nfl_mayflower',
    category: 'MOVING DAY',
    value: 0,
    clue: 'On a snowy night in March 1984, this team packed its belongings into Mayflower moving vans and slipped out of town for good.',
    correctAnswer: 'Baltimore Colts',
    distractors: ['Cleveland Browns', 'Houston Oilers', 'Oakland Raiders', 'Los Angeles Rams', 'St. Louis Cardinals', 'San Diego Chargers', 'New England Patriots'],
    aliases: ['colts', 'indianapolis colts', 'baltimore', 'baltimore colts'],
    sport: 'NFL',
    difficulty: 5,
    kind: 'team',
  },
  {
    id: 'final_nfl_helicopter',
    category: 'SUPER BOWL HEROES',
    value: 0,
    clue: 'At 37, this quarterback dived for a first down in Super Bowl XXXII and was spun like a helicopter. He got up and finally won his first ring.',
    correctAnswer: 'John Elway',
    distractors: ['Dan Marino', 'Steve Young', 'Jim Kelly', 'Warren Moon', 'Brett Favre', 'Phil Simms', 'Boomer Esiason'],
    aliases: ['elway', 'john elway'],
    sport: 'NFL',
    difficulty: 5,
    kind: 'person',
  },
  {
    id: 'final_nfl_favre_rival',
    category: 'SWITCHING SIDES',
    value: 0,
    clue: 'After 16 seasons in Green Bay, this quarterback spent a year with the Jets, then crossed over to the rival Vikings.',
    correctAnswer: 'Brett Favre',
    distractors: ['Warren Moon', 'Vinny Testaverde', 'Randall Cunningham', 'Donovan McNabb', 'Daunte Culpepper', 'Kerry Collins', 'Rich Gannon'],
    aliases: ['favre', 'brett favre'],
    sport: 'NFL',
    difficulty: 5,
    kind: 'person',
  },
  {
    id: 'final_nfl_shuffle',
    category: 'OFF THE FIELD',
    value: 0,
    clue: 'Weeks before winning the Super Bowl, players from this team released a rap song that made the Billboard Hot 100 and earned a Grammy nomination.',
    correctAnswer: 'Chicago Bears',
    distractors: ['San Francisco 49ers', 'Dallas Cowboys', 'Los Angeles Raiders', 'Miami Dolphins', 'New York Giants', 'Denver Broncos', 'Los Angeles Rams'],
    aliases: ['bears', 'chicago', 'chicago bears'],
    sport: 'NFL',
    difficulty: 5,
    kind: 'team',
  },
  {
    id: 'final_nfl_kelly',
    category: 'SO CLOSE',
    value: 0,
    clue: 'This Hall of Fame quarterback started four Super Bowls in a row and lost every one of them.',
    correctAnswer: 'Jim Kelly',
    distractors: ['Dan Marino', 'John Elway', 'Warren Moon', 'Boomer Esiason', 'Fran Tarkenton', 'Craig Morton', 'Ken Anderson'],
    aliases: ['kelly', 'jim kelly'],
    sport: 'NFL',
    difficulty: 5,
    kind: 'person',
  },
  {
    id: 'final_nfl_mahomes',
    category: 'CHAMPIONSHIP IMMORTALS',
    value: 0,
    clue: 'The son of a major league pitcher, this quarterback had been named Super Bowl MVP three times by the age of 28.',
    correctAnswer: 'Patrick Mahomes',
    distractors: ['Josh Allen', 'Joe Burrow', 'Jalen Hurts', 'Lamar Jackson', 'Justin Herbert', 'Dak Prescott', 'Russell Wilson'],
    aliases: ['mahomes', 'patrick mahomes'],
    sport: 'NFL',
    difficulty: 5,
    kind: 'person',
  },
  {
    id: 'final_nfl_eli',
    category: 'DRAFT DAY DRAMA',
    value: 0,
    clue: "The Chargers drafted this quarterback first overall in 2004 even though he had said he wouldn't play for them. He was traded the same day.",
    correctAnswer: 'Eli Manning',
    distractors: ['Philip Rivers', 'Ben Roethlisberger', 'Drew Brees', 'Carson Palmer', 'Alex Smith', 'David Carr', 'J.P. Losman'],
    aliases: ['manning', 'eli', 'eli manning'],
    sport: 'NFL',
    difficulty: 5,
    kind: 'person',
  },
  {
    id: 'final_nfl_eighteen_one',
    category: 'GIANT KILLERS',
    value: 0,
    clue: "This wild-card team won three playoff games on the road, then ruined New England's bid for a perfect 19-0 season.",
    correctAnswer: 'New York Giants',
    distractors: ['Green Bay Packers', 'Dallas Cowboys', 'Philadelphia Eagles', 'Chicago Bears', 'Seattle Seahawks', 'Carolina Panthers', 'Tampa Bay Buccaneers'],
    aliases: ['giants', 'new york', 'ny giants', 'new york giants'],
    sport: 'NFL',
    difficulty: 5,
    kind: 'team',
  },
  {
    id: 'final_nfl_vick',
    category: 'RUNNING QUARTERBACKS',
    value: 0,
    clue: 'In 2006 this left-hander became the first NFL quarterback to run for 1,000 yards in a season.',
    correctAnswer: 'Michael Vick',
    distractors: ['Randall Cunningham', 'Steve Young', 'Donovan McNabb', 'Daunte Culpepper', 'Steve McNair', 'Vince Young', 'Kordell Stewart'],
    aliases: ['vick', 'mike vick', 'michael vick'],
    sport: 'NFL',
    difficulty: 5,
    kind: 'person',
  },
  {
    id: 'final_nfl_browns_move',
    category: 'MOVING DAY',
    value: 0,
    clue: "In 1996 this team's players left town and became the Baltimore Ravens, but its name, colors and history stayed behind for a new team.",
    correctAnswer: 'Cleveland Browns',
    distractors: ['Houston Oilers', 'Los Angeles Rams', 'Cincinnati Bengals', 'San Diego Chargers', 'St. Louis Cardinals', 'Pittsburgh Steelers', 'Oakland Raiders'],
    aliases: ['browns', 'cleveland', 'cleveland browns'],
    sport: 'NFL',
    difficulty: 5,
    kind: 'team',
  },
  {
    id: 'final_nfl_ray_lewis',
    category: 'GOING OUT ON TOP',
    value: 0,
    clue: 'This linebacker was MVP of one Super Bowl, then ended his career by winning another with the same team 12 years later.',
    correctAnswer: 'Ray Lewis',
    distractors: ['Derrick Brooks', 'Brian Urlacher', 'Junior Seau', 'Tedy Bruschi', 'Zach Thomas', 'Terrell Suggs', 'Mike Vrabel'],
    aliases: ['lewis', 'ray lewis'],
    sport: 'NFL',
    difficulty: 5,
    kind: 'person',
  },
  {
    id: 'final_nfl_herschel',
    category: 'BLOCKBUSTERS',
    value: 0,
    clue: 'In 1989 Dallas traded this running back to Minnesota for a pile of players and draft picks that helped build a dynasty.',
    correctAnswer: 'Herschel Walker',
    distractors: ['Tony Dorsett', 'Emmitt Smith', 'Eric Dickerson', 'Roger Craig', 'Marcus Allen', 'Bo Jackson', 'Neal Anderson'],
    aliases: ['walker', 'herschel', 'herschel walker'],
    sport: 'NFL',
    difficulty: 5,
    kind: 'person',
  },
  {
    id: 'final_nfl_lombardi_last',
    category: 'SIDELINE LEGENDS',
    value: 0,
    clue: 'After winning five NFL championships in seven years, this coach finished his career with a single season in Washington.',
    correctAnswer: 'Vince Lombardi',
    distractors: ['George Halas', 'Tom Landry', 'Paul Brown', 'George Allen', 'Don Shula', 'Weeb Ewbank', 'Bud Grant'],
    aliases: ['lombardi', 'coach lombardi', 'vince lombardi'],
    sport: 'NFL',
    difficulty: 5,
    kind: 'person',
  },
  {
    id: 'final_nfl_mnf',
    category: 'MUST-SEE TV',
    value: 0,
    clue: 'Howard Cosell, Keith Jackson and Don Meredith were in the booth in September 1970 when this TV tradition kicked off.',
    correctAnswer: 'Monday Night Football',
    distractors: ['NFL Films Presents', 'The NFL Today', 'Inside the NFL', 'NFL RedZone', 'Hard Knocks', 'Fox NFL Sunday', 'NFL Primetime'],
    aliases: ['mnf', 'monday night', 'monday night football'],
    sport: 'NFL',
    difficulty: 5,
    kind: 'other',
  },
  {
    id: 'final_nfl_halftime',
    category: 'HALFTIME',
    value: 0,
    clue: "This singer's show at Super Bowl XXVII in 1993 helped turn halftime from a parade of marching bands into the biggest concert of the year.",
    correctAnswer: 'Michael Jackson',
    distractors: ['Stevie Wonder', 'Diana Ross', 'Paul McCartney', 'Phil Collins', 'Elton John', 'Gloria Estefan', 'Whitney Houston'],
    aliases: ['jackson', 'mj', 'king of pop', 'michael jackson'],
    sport: 'NFL',
    difficulty: 5,
    kind: 'person',
  },
  {
    id: 'final_nfl_bettis',
    category: 'GOING OUT ON TOP',
    value: 0,
    clue: 'This running back played his last NFL game in Detroit, the city where he grew up, and left it a Super Bowl champion.',
    correctAnswer: 'Jerome Bettis',
    distractors: ['Marshall Faulk', 'Curtis Martin', 'Edgerrin James', 'Corey Dillon', 'Shaun Alexander', 'Willie Parker', 'Barry Sanders'],
    aliases: ['bettis', 'the bus', 'jerome bettis'],
    sport: 'NFL',
    difficulty: 5,
    kind: 'person',
  },
  {
    id: 'final_nfl_candy',
    category: 'COOL UNDER PRESSURE',
    value: 0,
    clue: 'With 92 yards to go to win Super Bowl XXIII, this quarterback calmed his huddle by pointing out John Candy in the stands.',
    correctAnswer: 'Joe Montana',
    distractors: ['Steve Young', 'John Elway', 'Boomer Esiason', 'Dan Marino', 'Phil Simms', 'Troy Aikman', 'Jim Kelly'],
    aliases: ['montana', 'joe cool', 'joe montana'],
    sport: 'NFL',
    difficulty: 5,
    kind: 'person',
  },
  {
    id: 'final_nfl_shareholders',
    category: 'WHO OWNS THIS TEAM?',
    value: 0,
    clue: 'No billionaire owns this team. It belongs to hundreds of thousands of people who bought shares of stock in it.',
    correctAnswer: 'Green Bay Packers',
    distractors: ['Chicago Bears', 'Pittsburgh Steelers', 'New York Giants', 'Cleveland Browns', 'Detroit Lions', 'Kansas City Chiefs', 'Buffalo Bills'],
    aliases: ['packers', 'green bay', 'green bay packers'],
    sport: 'NFL',
    difficulty: 5,
    kind: 'team',
  },
  {
    id: 'final_nfl_saints',
    category: 'WORTH THE WAIT',
    value: 0,
    clue: "This team joined the NFL in 1967, didn't win a playoff game until the 2000 season, and won its first Super Bowl nine years after that.",
    correctAnswer: 'New Orleans Saints',
    distractors: ['Atlanta Falcons', 'Tampa Bay Buccaneers', 'Cincinnati Bengals', 'Seattle Seahawks', 'Detroit Lions', 'Arizona Cardinals', 'Carolina Panthers'],
    aliases: ['saints', 'new orleans', 'new orleans saints'],
    sport: 'NFL',
    difficulty: 5,
    kind: 'team',
  },
  {
    id: 'final_nfl_gruden',
    category: 'OLD FRIENDS',
    value: 0,
    clue: 'Traded to Tampa Bay for draft picks, this coach beat the team that had dealt him away in the Super Bowl that same season.',
    correctAnswer: 'Jon Gruden',
    distractors: ['Tony Dungy', 'Bill Callahan', 'Mike Shanahan', 'Brian Billick', 'Andy Reid', 'Bill Parcells', 'Dick Vermeil'],
    aliases: ['gruden', 'chucky', 'jon gruden'],
    sport: 'NFL',
    difficulty: 5,
    kind: 'person',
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

/** True when the text of `clue` names the answer of `other`, under any name it goes by ("the Eagles" for Philadelphia Eagles). */
function namesAnswerOf(clue: QuestionClue, other: QuestionClue): boolean {
  const answer = normalizeAnswer(other.correctAnswer);
  if ((clue.subjects ?? []).includes(answer) || (clue.mentions ?? []).includes(answer)) return true;
  const plain = (text: string) => ` ${text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
  const text = plain(clue.clue);
  return [other.correctAnswer, ...(other.aliases ?? [])].some((name) => plain(name).trim() !== '' && text.includes(plain(name)));
}

/**
 * Go for two: a follow-up to a clue just answered, from the same column at the same level. When
 * the column has none left it is one level up, then one level down, then another column's at the
 * same level. `avoid` is every other clue of this game (the boards, the Final, follow-ups already
 * played): the follow-up shares no answer or person with them, names none of their answers and offers
 * none as a wrong choice. A clue the group saw lately only comes up when there is no other, and one
 * the host flagged as bad never does.
 */
export function goForTwoClue(clue: QuestionClue, avoid: QuestionClue[], random: () => number = Math.random): QuestionClue | null {
  const game = [clue, ...avoid];
  const flagged = flaggedIds();
  const avoidIds = new Set(game.map((q) => q.id));
  // By choiceKey, so a franchise under another of its names is the same answer (St. Louis Rams, Los Angeles Rams).
  const answerKey = (q: QuestionClue) => choiceKey(q.correctAnswer, kindOfClue(q));
  const avoidAnswers = new Set(game.map(answerKey));
  const used = new Set<string>();
  for (const q of game) markClueUsed(q, used);
  const allowed = (q: QuestionClue) =>
    !avoidIds.has(q.id) && !flagged.has(q.id) && !q.hints?.length && !avoidAnswers.has(answerKey(q)) &&
    !namesAnswerOf(clue, q) && !namesAnswerOf(q, clue);
  const level = clue.difficulty;
  const near = getActiveCategories()
    .filter((c) => c.id !== 'nfl_custom_column')
    .flatMap((c) => c.clues)
    .filter((q) => Math.abs(q.difficulty - level) <= 1 && allowed(q));
  const pick = (fits: (q: QuestionClue) => boolean): QuestionClue[] => {
    const pool = near.filter(fits);
    for (const sameColumn of [true, false]) {
      for (const d of [level, level + 1, level - 1]) {
        const found = pool.filter((q) => (q.categoryId === clue.categoryId) === sameColumn && q.difficulty === d);
        if (found.length) return found;
      }
    }
    return [];
  };
  const apart = (q: QuestionClue) => !clueOverlaps(q, used);
  let pool = pick((q) => apart(q) && !isRecentlySeen(q.id));
  // Everything that fits was seen lately: the one seen longest ago.
  if (!pool.length) pool = freshFirst(pick(apart)).slice(0, 1);
  // Nothing keeps clear of the whole game: at least never an answer of it, nor anything the clue just played gives away.
  if (!pool.length) pool = freshFirst(pick(() => true)).slice(0, 1);
  if (!pool.length) return null;
  const q = pool[Math.floor(random() * pool.length)];
  return {...withoutAnswersOf(q, game), isBonusWager: false};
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
    round1Board: keepAnswersOutOfChoices(round1Board),
    round2Board: keepAnswersOutOfChoices(round2Board),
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
  const smartDistractors = clue.sheetChoices ? clue.distractors : generateSmartDistractors(
    clue.correctAnswer,
    clue.sport,
    clue.category,
    clue.distractors,
    clue.clue,
    clue.kind,
    clue.id
  );

  const cleanCorrect = sanitizeAnswerChoice(clue.correctAnswer);
  const pickedDistractors = smartDistractors
    .map(sanitizeAnswerChoice)
    .filter((d) => normalizeAnswer(d) !== normalizeAnswer(cleanCorrect))
    .slice(0, neededDistractorCount);

  const optionsPool = [cleanCorrect, ...pickedDistractors];

  // In an order of the clue's own, so two devices with the same clue show the same thing.
  return shuffleWith(optionsPool, seededRandom(`order|${clue.id}|${mode}`));
}

// Judging typed and spoken answers lives in judging.ts.
export {checkTypedAnswer, matchSpokenOption, pickSpokenTypedAnswer, wrongChoicesThatAreRight, SAME_FIRST_NAMES} from './judging';
