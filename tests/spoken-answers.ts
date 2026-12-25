// Checks that spoken answers map to the right multiple-choice option.
// Usage: npm run test:voice
import { answerAliases, checkTypedAnswer, matchSpokenOption, pickSpokenTypedAnswer, QuestionClue } from '../triviaData';
import { hideAnswer } from '../game/types';

const TEXAS = ['Texas', 'Texas A&M', 'Texas Tech', 'TCU'];
const CAROLINA = ['North Carolina', 'North Carolina State', 'South Carolina', 'East Carolina', 'Coastal Carolina', 'Western Carolina', 'Duke', 'Wake Forest'];
const DOMES = ['Mercedes-Benz Stadium', 'Mercedes-Benz Superdome', 'AT&T Stadium', 'SoFi Stadium'];
const COACHES = ['John Harbaugh', 'Jim Harbaugh', 'Sean Payton', 'Mike Tomlin'];
const QBS = ['Patrick Mahomes', 'Josh Allen', 'Joe Burrow', 'Lamar Jackson'];
const MIAMI = ['Miami', 'Miami of Ohio', 'Florida', 'Florida State'];

const cases: [string[], string[], string | null][] = [
  [['mahomes'], ['Patrick Mahomes', 'Josh Allen', 'Joe Burrow', 'Lamar Jackson'], 'Patrick Mahomes'],
  [['the chiefs'], ['Kansas City Chiefs', 'Buffalo Bills', 'Detroit Lions', 'Philadelphia Eagles'], 'Kansas City Chiefs'],
  [['round six'], ['Round 6', 'Round 7', 'Round 2', 'Round 5'], 'Round 6'],
  [['sixth round'], ['Round 6', 'Round 7', 'Round 2', 'Round 5'], 'Round 6'],
  [['thirteen'], ['11', '12', '13', '14'], '13'],
  [['twenty nine to thirteen'], ['29-13', '32-13', '29-20', '26-10'], '29-13'],
  [['Saquon Barkley'], ['Saquon Barkley', 'Derrick Henry', 'Josh Jacobs', 'Bijan Robinson'], 'Saquon Barkley'],
  [['new york'], ['New York Jets', 'New York Giants', 'Dallas Cowboys', 'Miami Dolphins'], null],
  [['giants'], ['New York Jets', 'New York Giants', 'Dallas Cowboys', 'Miami Dolphins'], 'New York Giants'],
  [['pizza'], ['Patrick Mahomes', 'Josh Allen', 'Joe Burrow', 'Lamar Jackson'], null],
  [['brock party', 'brock purdy'], ['Brock Purdy', 'Kirk Cousins', 'Sam Darnold', 'Baker Mayfield'], 'Brock Purdy'],
  [['ohio state'], ['Ohio St.', 'Michigan', 'Alabama', 'Georgia'], 'Ohio St.'],
  [['the forty niners'], ['San Francisco 49ers', 'Seattle Seahawks', 'Los Angeles Rams', 'Arizona Cardinals'], 'San Francisco 49ers'],
  [['caesars superdome'], ['Caesars Superdome', 'Acrisure Stadium', 'State Farm Stadium', "Levi's Stadium"], 'Caesars Superdome'],
  // An option said exactly wins, however close another option is.
  [['texas'], TEXAS, 'Texas'],
  [['texas a&m'], TEXAS, 'Texas A&M'],
  [['texas a and m'], TEXAS, 'Texas A&M'],
  [['texas tech'], TEXAS, 'Texas Tech'],
  [['north carolina'], CAROLINA, 'North Carolina'],
  [['north carolina state'], CAROLINA, 'North Carolina State'],
  [['south carolina'], CAROLINA, 'South Carolina'],
  [['carolina'], CAROLINA, null],
  [['miami'], MIAMI, 'Miami'],
  [['miami of ohio'], MIAMI, 'Miami of Ohio'],
  [['mercedes benz stadium'], DOMES, 'Mercedes-Benz Stadium'],
  [['mercedes-benz superdome'], DOMES, 'Mercedes-Benz Superdome'],
  [['the superdome'], DOMES, 'Mercedes-Benz Superdome'],
  [['mercedes benz'], DOMES, null],
  [['jim harbaugh'], COACHES, 'Jim Harbaugh'],
  [['john harbaugh'], COACHES, 'John Harbaugh'],
  [['harbaugh'], COACHES, null],
  // One option's words inside another's: the longest one heard in full wins.
  [['i think north carolina state'], CAROLINA, 'North Carolina State'],
  [['what is north carolina'], CAROLINA, 'North Carolina'],
  [['it is texas a and m i think'], TEXAS, 'Texas A&M'],
  [['is it miami of ohio'], MIAMI, 'Miami of Ohio'],
  // Jeopardy phrasing, fillers and units come off first.
  [['who is patrick mahomes'], QBS, 'Patrick Mahomes'],
  [["i think it's mahomes"], QBS, 'Patrick Mahomes'],
  [['who is jim harbaugh'], COACHES, 'Jim Harbaugh'],
  [['what is 13'], ['11', '12', '13', '14'], '13'],
  [['13 yards'], ['11', '12', '13', '14'], '13'],
  [['thirteen yards'], ['11', '12', '13', '14'], '13'],
  [['thirty'], ['11', '12', '13', '14'], null],
  [['what is round six'], ['Round 6', 'Round 7', 'Round 2', 'Round 5'], 'Round 6'],
  [['what are the falcons'], ['Atlanta Falcons', 'New Orleans Saints', 'Carolina Panthers', 'Tampa Bay Buccaneers'], 'Atlanta Falcons'],
];

let failed = 0;
for (const [heard, options, want] of cases) {
  const got = matchSpokenOption(heard, options);
  const ok = got === want;
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} heard "${heard[0]}" -> ${got} (want ${want})`);
}

// Mic in the typed modes: of the recognizer's guesses, the one the judge accepts is the one sent.
const clue = (answer: string, kind: QuestionClue['kind']): QuestionClue => ({
  id: 'x', category: 'T', value: 200, clue: 'x', correctAnswer: answer, distractors: [], aliases: answerAliases(answer, [], false, kind),
  sport: 'NFL', difficulty: 1, kind,
});
const picks: [string[], QuestionClue, string, boolean][] = [
  // [what was heard, the clue, the guess that should be sent, does it count?]
  [['tom bradley', 'tom brady'], clue('Tom Brady', 'person'), 'tom brady', true],
  [['tom grady', 'tom brady'], clue('Tom Brady', 'person'), 'tom grady', true], // one slip in the last name already counts
  [['who is tom brady'], clue('Tom Brady', 'person'), 'who is tom brady', true],
  [["i think it's brady"], clue('Tom Brady', 'person'), "i think it's brady", true],
  [['peyton manning', 'eli manning'], clue('Tom Brady', 'person'), 'peyton manning', false],
  [['ninety eight yards'], clue('98', 'number'), 'ninety eight yards', true],
  [['ninety nine yards'], clue('98', 'number'), 'ninety nine yards', false],
  [['the forty niners'], clue('San Francisco 49ers', 'team'), 'the forty niners', true],
  [['what is the music city miracle'], clue('Music City Miracle', 'other'), 'what is the music city miracle', true],
  [['miracle'], clue('Music City Miracle', 'other'), 'miracle', false],
  [['lambo', 'lambeau'], clue('Lambeau Field', 'stadium'), 'lambeau', true],
];
for (const [heard, q, want, counts] of picks) {
  const got = pickSpokenTypedAnswer(heard, q, 0.75);
  const ok = got === want && checkTypedAnswer(got, q, 0.75) === counts;
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} heard "${heard.join('" / "')}" for ${q.correctAnswer} -> sends "${got}", ${checkTypedAnswer(got, q, 0.75) ? 'right' : 'wrong'}`);
}
// A phone's copy of the clue has no answer (and doesn't say what kind of answer it is): the phone
// sends its first guess and all the others along, and the host picks.
const hidden = hideAnswer(clue('Tom Brady', 'person'));
const phoneOk = pickSpokenTypedAnswer(['tom bradley', 'tom brady'], hidden, 0.75) === 'tom bradley' && !checkTypedAnswer('tom brady', hidden) && hidden.kind === undefined;
if (!phoneOk) failed++;
console.log(`${phoneOk ? 'ok  ' : 'FAIL'} a phone, which has no answer, passes its first guess along and learns nothing about the answer`);
if (failed) process.exit(1);
