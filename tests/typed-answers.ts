// Checks which typed answers count as correct, using real questions from the NFL bank.
// Usage: npm run test:typed
import { readFileSync } from 'node:fs';
import { AnswerKind, answerAliases, checkTypedAnswer, getActiveCategories, loadExternalQuestionBank, QuestionClue, wrongChoicesThatAreRight } from '../triviaData';
import { liveColumns } from './live-columns';

const bank = JSON.parse(readFileSync(new URL('../public/questions/nfl.json', import.meta.url), 'utf8'));
(globalThis as any).fetch = async () => ({ ok: true, json: async () => bank });

const clues = new Map<string, QuestionClue>();
const findClue = (answer: string) => {
  const clue = clues.get(answer) ?? outOfSeason.get(answer);
  if (!clue) throw new Error(`No question with answer "${answer}" in the bank`);
  return clue;
};

const cases: [string, string, boolean][] = [
  // [correct answer, what the player typed, should it count?]
  ['Round 4', 'Round 4', true],
  ['Round 4', 'round four', true],
  ['Round 4', '4th', true],
  ['Round 4', 'Round 3', false],
  ['Round 4', 'round', false],
  ['Round 4', '14', false],
  ['23-16', '23-16', true],
  ['23-16', '23 16', true],
  ['23-16', '23-17', false],
  ['San Francisco 49ers', '49ers', true],
  ['San Francisco 49ers', 'niners', true],
  ['Ohio State', 'Ohio State', true],
  ['Ohio State', 'Ohio St.', true],
  ['Ohio State', 'Michigan St.', false],
  ['Ohio State', 'st', false],
  // Schools go by other names, and the last word of a school is a different school.
  ['Boston College', 'boston college', true],
  ['Boston College', 'boston col.', true],
  ['Boston College', 'col', false],
  ['Mississippi', 'ole miss', true],
  ['North Carolina State', 'nc state', true],
  ['North Carolina State', 'north carolina', false],
  ['Central Florida', 'ucf', true],
  ['Central Florida', 'florida', false],
  ['West Virginia', 'virginia', false],
  ['Pittsburgh', 'pitt', true],
  ['USC', 'southern cal', true],
  ['LSU', 'louisiana state', true],
  ['Miami of Ohio', 'miami ohio', true],
  ['Acrisure Stadium', 'stadium', false],
  ['Acrisure Stadium', 'acrisure', true],
  // A city with two teams doesn't name one.
  ['New York Giants', 'new york', false],
  ['New York Giants', 'giants', true],
  ['Los Angeles Rams', 'los angeles', false],
  ['Pittsburgh Steelers', 'pittsburgh', true],
  ['Kansas City Chiefs', 'chiefs', true],
  ['Kansas City Chiefs', 'the chiefs', true],
  ['Kansas City Chiefs', 'KC Chiefs', true],
  ['Kansas City Chiefs', 'kansas city cheifs', true],
  ['Bruce Smith', 'Bruce Smith', true],
  ['Bruce Smith', 'smith', true],
  ['Bruce Smith', 'Emmitt Smith', false],
  ['Peyton Manning', 'Eli Manning', false],
  ['Peyton Manning', 'peyton maning', true],
  ['Peyton Manning', 'manning', true],
  // Short and long first names are the same person.
  ['Patrick Mahomes', 'Pat Mahomes', true],
  ['Patrick Mahomes', 'Peyton Mahomes', false],
  ['Matthew Stafford', 'matt stafford', true],
  ['Tom Brady', 'Thomas Brady', true],
  // A team that moved counts under any of its names, but not another team's.
  ['Oakland Raiders', 'Las Vegas Raiders', true],
  ['Las Vegas Raiders', 'oakland raiders', true],
  ['St. Louis Rams', 'Los Angeles Rams', true],
  ['San Diego Chargers', 'LA Chargers', true],
  ['San Diego Chargers', 'Los Angeles Rams', false],
  ['Washington Redskins', 'Commanders', true],
  ['Washington Redskins', 'Washington Commanders', true],
  ['Oakland Raiders', 'Oakland Athletics', false],
];

// Clues written out here, so each rule is tested whatever this week's bank holds. `kind` is what the
// question builder says the answer is (without one the engine guesses from the spelling), and
// `wrong` are the clue's own wrong choices.
interface Made {
  answer: string;
  kind?: AnswerKind;
  wrong?: string[];
  aliases?: string[];
}
const made = (m: Made): QuestionClue => ({
  id: `made_${m.answer}`, category: 'Test', value: 200, clue: 'x', correctAnswer: m.answer, distractors: m.wrong ?? [],
  aliases: answerAliases(m.answer, m.aliases ?? [], m.kind === 'college', m.kind), sport: 'NFL', difficulty: 3,
  ...(m.kind ? {kind: m.kind} : {}),
});

const madeCases: [Made, [string, boolean][]][] = [
  // A first name in front of the right last name has to be that person's first name.
  [{answer: 'John Harbaugh', kind: 'person', wrong: ['Jim Harbaugh', 'Sean Payton', 'Mike Tomlin']},
    [['John Harbaugh', true], ['harbaugh', true], ['Jon Harbaugh', true], ['Johnny Harbaugh', true], ['john harbough', true],
      ['Jim Harbaugh', false], ['Jack Harbaugh', false], ['J. Harbaugh', false]]],
  [{answer: 'Jon Gruden', kind: 'person', wrong: ['Jay Gruden', 'Bill Callahan']},
    [['Jay Gruden', false], ['John Gruden', true], ['jon gruden', true], ['gruden', true], ['Jon Grudden', true]]],
  [{answer: 'Hue Jackson', kind: 'person'}, [['Bo Jackson', false], ['Lamar Jackson', false], ['hue jackson', true], ['jackson', true], ['Hue Jacksen', true]]],
  [{answer: 'Brad Johnson', kind: 'person', wrong: ['Rob Johnson', 'Trent Dilfer']},
    [['Rob Johnson', false], ['johnson', true], ['Brad Johnson', true], ['Brd Johnson', true]]],
  [{answer: 'T.J. Watt', kind: 'person', wrong: ['J.J. Watt', 'Myles Garrett']},
    [['TJ Watt', true], ['t j watt', true], ['T. J. Watt', true], ['watt', true], ['J.J. Watt', false], ['jj watt', false], ['DJ Watt', false]]],
  [{answer: 'Patrick Mahomes', kind: 'person'},
    [['Pat Mahomes', true], ['Patrik Mahomes', true], ['Patrick Mahones', true], ['P Mahomes', true], ['Peyton Mahomes', false]]],
  [{answer: 'Jonathan Taylor', kind: 'person'}, [['Jon Taylor', true], ['Jonathon Taylor', true], ['taylor', true], ['John Taylor', false], ['Fred Taylor', false]]],
  [{answer: 'Kenneth Walker III', kind: 'person'},
    [['ken walker', true], ['Kenneth Walker', true], ['walker', true], ['Kenneth Walker III', true], ['kenneth walker the third', true], ['Javon Walker', false]]],
  [{answer: 'Steven Jackson', kind: 'person'}, [['Stephen Jackson', true], ['Steve Jackson', true], ['Fred Jackson', false]]],
  [{answer: 'Bill Belichick', kind: 'person'}, [['William Belichick', true], ['belichik', true], ['Bob Belichick', false]]],
  [{answer: 'Ha Ha Clinton-Dix', kind: 'person'}, [['clinton-dix', true], ['clinton dix', true], ['haha clinton-dix', true], ['Bill Clinton', false]]],
  [{answer: 'Amon-Ra St. Brown', kind: 'person', wrong: ['Equanimeous St. Brown', 'Jameson Williams']},
    [['st brown', true], ['brown', true], ['amon ra st brown', true], ['Amon-Ra Saint Brown', true], ['Equanimeous St. Brown', false], ['Antonio Brown', false]]],
  [{answer: 'Demarcus Van Dyke', kind: 'person'}, [['van dyke', true], ['dyke', true], ['vandyke', true], ['Dan Dyke', false], ['Ryan Dyke', false]]],
  // Last name first, and a school with "University" around it.
  [{answer: 'Tom Brady', kind: 'person', wrong: ['Joe Brady', 'Peyton Manning']},
    [['Brady, Tom', true], ['brady tom', true], ['brady thomas', true], ['Brady, Joe', false], ['Manning, Peyton', false], ['brady brady', false]]],
  [{answer: 'Alabama', kind: 'college', wrong: ['Alabama State', 'Auburn', 'South Alabama']},
    [['University of Alabama', true], ['alabama university', true], ['univ. of alabama', true], ['Alabama State University', false],
      ['University of South Alabama', false], ['university', false], ['University of Auburn', false]]],
  [{answer: 'Ohio State', kind: 'college', wrong: ['Ohio', 'Michigan State']},
    [['Ohio State University', true], ['the ohio state university', true], ['Ohio University', false], ['ohio', false], ['Michigan State University', false]]],
  // "Who is ...", "I think ..." and the like come off before judging.
  [{answer: 'Tom Brady', kind: 'person'},
    [['who is tom brady', true], ['Who was Tom Brady?', true], ["who's tom brady", true], ["it's tom brady", true], ['i think tom brady', true],
      ["i think it's tom brady", true], ['is it tom brady?', true], ['tom brady i think', true], ['um tom brady', true], ['who is brady', true],
      ['Tpm Brady', true], ['Thomas Brady', true], ['Tim Brady', false], ['who is peyton manning', false], ['who is', false], ['i think', false],
      ['what is', false], ['?', false]]],
  [{answer: 'The Catch', kind: 'other', wrong: ['Helmet Catch', 'The Drive']},
    [['what is the catch', true], ['the catch', true], ['catch', true], ["what's the catch?", true], ['helmet catch', false], ['what is the drive', false]]],
  [{answer: 'Hail Mary', kind: 'other'}, [['what is a hail mary', true], ['a hail mary', true], ['hail marry', true], ['mary', false]]],
  // An answer that is one of the clue's own wrong choices is wrong.
  [{answer: 'Helmet Catch', kind: 'other', wrong: ['The Catch', 'Philly Special', 'Immaculate Reception']},
    [['The Catch', false], ['catch', false], ['helmet catch', true], ['the helmet catch', true], ['what is the helmet catch', true], ['helmit catch', true]]],
  [{answer: 'Texas', kind: 'college', wrong: ['Texas A&M', 'Texas Tech', 'TCU']},
    [['Texas A&M', false], ['texas a and m', false], ['Texas Tech', false], ['texas', true], ['what is texas', true]]],
  [{answer: 'Texas A&M', kind: 'college', wrong: ['Texas', 'Texas Tech']},
    [['texas', false], ['texas a&m', true], ['texas a and m', true], ['texas am', true], ['Texas A & M', true]]],
  [{answer: 'Miami of Ohio', kind: 'college', wrong: ['Miami', 'Ohio']},
    [['Miami', false], ['ohio', false], ['miami ohio', true], ['Miami (Ohio)', true], ['miami of ohio', true]]],
  [{answer: 'Las Vegas Raiders', kind: 'team', wrong: ['Los Angeles Chargers', 'Denver Broncos', 'Kansas City Chiefs']},
    [['Los Angeles Chargers', false], ['los angeles', false], ['raiders', true], ['Oakland Raiders', true], ['LA Raiders', true], ['las vegas', true]]],
  [{answer: 'Los Angeles Rams', kind: 'team', wrong: ['Los Angeles Raiders', 'Los Angeles Chargers']},
    [['Los Angeles Raiders', false], ['los angeles', false], ['rams', true], ['St. Louis Rams', true], ['la rams', true]]],
  [{answer: 'M&T Bank Stadium', kind: 'stadium', wrong: ['U.S. Bank Stadium', 'Bank of America Stadium']},
    [['U.S. Bank Stadium', false], ['us bank', false], ['bank', false], ['m&t bank', true], ['mt bank stadium', true], ['m and t bank', true]]],
  // What the answer is decides which short forms count.
  [{answer: 'Music City Miracle', kind: 'other'}, [['Miracle', false], ['music city', false], ['music city miracle', true], ['the music city miracle', true]]],
  [{answer: 'Doomsday Defense', kind: 'other'}, [['Defense', false], ['doomsday defense', true], ['doomsday defence', true]]],
  [{answer: 'South Carolina', kind: 'college'}, [['Carolina', false], ['North Carolina', false], ['south carolina', true]]],
  [{answer: 'Notre Dame', kind: 'college'}, [['Dame', false], ['notre dame', true]]],
  [{answer: 'Tom Brady'}, [['brady', true], ['Joe Brady', false]]], // no kind: the guess still knows a name
  [{answer: 'Lambeau Field'}, [['lambeau', true]]], // no kind: a stadium by its last word
  // A team's nickname or city, whatever the clue lists as aliases.
  [{answer: 'Atlanta Falcons', kind: 'team'},
    [['falcons', true], ['the falcons', true], ['atlanta', true], ['what are the falcons', true], ['Atlanta Hawks', false], ['saints', false]]],
  [{answer: 'New England Patriots', kind: 'team'}, [['pats', true], ['new england', true], ['patriots', true], ['ne patriots', true], ['new england revolution', false]]],
  [{answer: 'New York Giants', kind: 'team', wrong: ['New York Jets']}, [['new york', false], ['jets', false], ['new york jets', false], ['giants', true], ['ny giants', true]]],
  [{answer: 'San Francisco 49ers', kind: 'team'},
    [['forty niners', true], ['the forty-niners', true], ['49ers', true], ['niners', true], ['san francisco forty niners', true], ['sf 49ers', true], ['forty', false]]],
  // A team that moved counts under its old name, but its old city alone is somebody else's now.
  [{answer: 'Indianapolis Colts', kind: 'team'}, [['baltimore', false], ['Baltimore Ravens', false], ['Baltimore Colts', true], ['colts', true], ['indianapolis', true]]],
  [{answer: 'Tennessee Titans', kind: 'team', wrong: ['Houston Texans', 'Indianapolis Colts']},
    [['houston', false], ['Houston Texans', false], ['texans', false], ['Houston Oilers', true], ['oilers', true], ['titans', true], ['tennessee', true]]],
  [{answer: 'Arizona Cardinals', kind: 'team', wrong: ['St. Louis Rams', 'Seattle Seahawks']},
    [['St. Louis Cardinals', true], ['Phoenix Cardinals', true], ['cardinals', true], ['cards', true], ['arizona', true], ['st louis', false],
      ['phoenix', false], ['St. Louis Rams', false]]],
  [{answer: 'Los Angeles Chargers', kind: 'team', wrong: ['Los Angeles Rams', 'Las Vegas Raiders']},
    [['San Diego Chargers', true], ['chargers', true], ['la chargers', true], ['bolts', true], ['san diego', false], ['los angeles', false], ['LA Rams', false]]],
  [{answer: 'Washington Football Team', kind: 'team'},
    [['team', false], ['football', false], ['football team', true], ['washington', true], ['commanders', true], ['Washington Redskins', true]]],
  [{answer: 'Washington Football Team'}, [['team', false], ['football team', true], ['washington', true]]], // no kind
  // Nothing typed, or only filler, is never right.
  [{answer: 'Tom Brady', kind: 'person'}, [['', false], ['   ', false], ['the', false], ['tom', false], ['brady brady', false], ['jr', false]]],
  [{answer: 'Tom Brady', kind: 'person'}, [['constructor', false], ['tom constructor', false], ['toString brady', false], ['__proto__', false], ['brady constructor', false]]],
  [{answer: 'Kansas City Chiefs', kind: 'team'}, [['constructor', false], ['valueOf chiefs', false], ['hasOwnProperty', false]]],
  [{answer: '7', kind: 'number'}, [['constructor', false], ['7 constructor', false], ['toString', false]]],
  [{answer: '7', kind: 'number'}, [['7.', true], ['#7', true], ['07', true], ['seven?', true], ['7 or 8', false], ['7 8', false], ['17', false], ['', false]]],
  // Stadiums go by the part that isn't "Stadium" or "Field", unless two stadiums share it.
  [{answer: 'Lambeau Field', kind: 'stadium'}, [['lambeau', true], ['lambeau field', true], ['field', false], ['stadium', false]]],
  [{answer: 'GEHA Field at Arrowhead Stadium', kind: 'stadium', wrong: ['Arrowhead Pond', 'Soldier Field']},
    [['arrowhead', true], ['arrowhead stadium', true], ['geha field', true], ['stadium', false], ['field', false]]],
  [{answer: 'Soldier Field', kind: 'stadium'}, [['soldier field', true], ['soldier', true], ['soldiers field', true], ['dome', false]]],
  [{answer: 'Mercedes-Benz Stadium', kind: 'stadium', wrong: ['Mercedes-Benz Superdome', 'AT&T Stadium']},
    [['mercedes benz', false], ['Mercedes Benz Superdome', false], ['superdome', false], ['stadium', false], ['mercedes-benz stadium', true]]],
  [{answer: 'Mercedes-Benz Superdome', kind: 'stadium', wrong: ['Mercedes-Benz Stadium']},
    [['mercedes benz', false], ['dome', false], ['superdome', true], ['the superdome', true], ['mercedes benz superdome', true]]],
  // Numbers: the digits have to be right, said any way, with a unit if you like.
  [{answer: '98', kind: 'number'},
    [['98', true], ['98 yards', true], ['98 yard', true], ['ninety eight', true], ['ninety-eight yards', true], ['what is 98', true], ['98?', true],
      ['99 yards', false], ['98 pizzas', false], ['9', false]]],
  [{answer: '3', kind: 'number'}, [['three', true], ['3 touchdowns', true], ['three sacks', true], ['thirteen', false], ['33', false]]],
  [{answer: 'Round 3'}, [['round three', true], ['third round', true], ['the third round', true], ['3rd', true], ['pizza 3', false], ['round 2', false], ['round', false]]],
  [{answer: '1985', kind: 'year'}, [['in 1985', true], ['nineteen eighty five', true], ['1985 season', true], ['1986', false], ['85', false]]],
  [{answer: '23-16', kind: 'score'}, [['23 to 16', true], ['twenty three sixteen', true], ['23-17', false], ['16-23', false]]],
];

// Answers that only the columns about the season being played ask for: out of season a clue written here
// stands in. In season it must come from the bank.
const outOfSeason = new Map<string, QuestionClue>();

async function main() {
  await loadExternalQuestionBank();
  for (const cat of getActiveCategories()) for (const q of cat.clues) if (!clues.has(q.correctAnswer)) clues.set(q.correctAnswer, q);
  if (!liveColumns(bank).thisWeek) {
    outOfSeason.set('Acrisure Stadium', made({answer: 'Acrisure Stadium', kind: 'stadium', wrong: ['Lambeau Field', 'Soldier Field', 'Lincoln Financial Field']}));
    if (!clues.has('Acrisure Stadium')) console.log('note: the stadium column is out of season, so a clue written in this test stands in for Acrisure Stadium');
  }

  let failed = 0;
  for (const [answer, typed, want] of cases) {
    const got = checkTypedAnswer(typed, findClue(answer), 0.75);
    if (got !== want) failed++;
    console.log(`${got === want ? 'ok  ' : 'FAIL'} "${typed}" for ${answer} -> ${got ? 'correct' : 'wrong'}`);
  }
  for (const [m, tries] of madeCases) {
    const clue = made(m);
    for (const [typed, want] of tries) {
      const got = checkTypedAnswer(typed, clue, 0.75);
      if (got !== want) failed++;
      console.log(`${got === want ? 'ok  ' : 'FAIL'} "${typed}" for ${m.answer}${m.kind ? ` (${m.kind})` : ''} -> ${got ? 'correct' : 'wrong'}`);
    }
  }
  // A wrong choice that is the answer under another name is a fault in the bank: the reply still counts.
  const rams = made({answer: 'St. Louis Rams', kind: 'team', wrong: ['Los Angeles Rams', 'Seattle Seahawks']});
  const twin = checkTypedAnswer('Los Angeles Rams', rams) && wrongChoicesThatAreRight(rams).join() === 'Los Angeles Rams';
  if (!twin) failed++;
  console.log(`${twin ? 'ok  ' : 'FAIL'} "Los Angeles Rams" counts for the St. Louis Rams even when the clue lists it as wrong, and is reported`);
  if (failed) process.exit(1);
  console.log(`${cases.length + madeCases.reduce((n, [, t]) => n + t.length, 0) + 1} typed answers checked`);
}

main();
