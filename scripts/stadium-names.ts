/**
 * What a building was called when a game was played there. The nflverse game rows give some of them a
 * later or an earlier name ("Mercedes-Benz Superdome" for Super Bowl LIX, played in the Caesars
 * Superdome). Only the buildings the rows have wrong are here, by nflverse stadium id, with the season
 * each name was first used in; every year was read in the building's Wikipedia article (2026-12-31).
 * A new name after that comes from the rows themselves.
 */
const NAMES: Record<string, { from: number; name: string }[]> = {
  CLE00: [{ from: 1999, name: 'Cleveland Browns Stadium' }, { from: 2013, name: 'FirstEnergy Stadium' }, { from: 2023, name: 'Cleveland Browns Stadium' }, { from: 2024, name: 'Huntington Bank Field' }],
  JAX00: [{ from: 1999, name: 'Alltel Stadium' }, { from: 2007, name: 'Jacksonville Municipal Stadium' }, { from: 2010, name: 'EverBank Field' }, { from: 2018, name: 'TIAA Bank Field' }, { from: 2023, name: 'EverBank Stadium' }],
  NOR00: [{ from: 1999, name: 'Louisiana Superdome' }, { from: 2011, name: 'Mercedes-Benz Superdome' }, { from: 2021, name: 'Caesars Superdome' }],
  WAS00: [{ from: 1999, name: 'Jack Kent Cooke Stadium' }, { from: 2000, name: 'FedExField' }, { from: 2024, name: 'Northwest Stadium' }],
  BUF00: [{ from: 1999, name: 'Ralph Wilson Stadium' }, { from: 2016, name: 'New Era Field' }, { from: 2020, name: 'Bills Stadium' }, { from: 2021, name: 'Highmark Stadium' }],
  MIA00: [{ from: 1999, name: 'Pro Player Stadium' }, { from: 2005, name: 'Dolphins Stadium' }, { from: 2006, name: 'Dolphin Stadium' }, { from: 2009, name: 'Land Shark Stadium' }, { from: 2010, name: 'Sun Life Stadium' }, { from: 2016, name: 'Hard Rock Stadium' }],
  SFO00: [{ from: 1999, name: '3Com Park' }, { from: 2002, name: 'Candlestick Park' }, { from: 2004, name: 'Monster Park' }, { from: 2008, name: 'Candlestick Park' }],
  DEN00: [{ from: 2001, name: 'Invesco Field at Mile High' }, { from: 2011, name: 'Sports Authority Field at Mile High' }, { from: 2018, name: 'Broncos Stadium at Mile High' }, { from: 2019, name: 'Empower Field at Mile High' }],
  LAX97: [{ from: 2017, name: 'StubHub Center' }, { from: 2019, name: 'Dignity Health Sports Park' }],
  LON02: [{ from: 2019, name: 'Tottenham Hotspur Stadium' }],
};
/** The last season the table above was checked for: after it, the rows are right or the names are new. */
const CHECKED_TO = 2026;

export function stadiumThen(id: string, listed: string, season: number, round = 'REG'): string {
  // The naming deal changed two weeks before Super Bowl XLIV.
  if (id === 'MIA00' && season === 2009 && round === 'SB') return 'Sun Life Stadium';
  // A London game listed under the home team's own building.
  if (/^Tottenham/.test(listed)) return 'Tottenham Hotspur Stadium';
  if (season > CHECKED_TO) return listed;
  return NAMES[id]?.filter((n) => n.from <= season).pop()?.name ?? listed;
}

/** What people call a building besides its full names, by stadium id. */
const SHORT: Record<string, string[]> = {
  NOR00: ['Superdome', 'New Orleans Superdome'], KAN00: ['Arrowhead', 'Arrowhead Stadium'], SFO00: ['Candlestick', 'The Stick', '3Com Park at Candlestick Point'],
  DEN00: ['Mile High', 'Mile High Stadium'], DEN99: ['Mile High'], MIN00: ['Metrodome', 'The Metrodome', 'Mall of America Field at Hubert H. Humphrey Metrodome'], DET99: ['Silverdome'], SEA98: ['Kingdome', 'The Kingdome'],
  IND99: ['Hoosier Dome'], OAK00: ['Oakland Coliseum', 'Oakland Alameda Coliseum', 'Overstock.com Coliseum'], LAX99: ['LA Coliseum', 'L.A. Coliseum', 'The Coliseum', 'Los Angeles Coliseum'],
  CIN99: ['Riverfront Stadium', 'Riverfront'], STL00: ['TWA Dome', 'The Dome'], DAL00: ['Jerry World', 'AT&T Stadium', 'Cowboys Stadium'], MIA00: ['Joe Robbie Stadium'], SDG00: ['Jack Murphy Stadium', 'SDCCU Stadium'],
  BUF00: ['Rich Stadium'], WAS00: ['Jack Kent Cooke Stadium', 'Redskins Stadium', 'Commanders Field', 'FedEx Field'], BOS99: ['Sullivan Stadium'], PHI99: ['The Vet', 'Vet Stadium'], NYC01: ['MetLife', 'New Meadowlands Stadium'],
  NYC00: ['The Meadowlands', 'Meadowlands'], PHI00: ['The Linc', 'Lincoln Financial'], PHO00: ['Cardinals Stadium'], SEA00: ['Seahawks Stadium'], NAS00: ['The Coliseum', 'Adelphia Coliseum'], SFO01: ["Levi's"], LAX97: ['Home Depot Center'],
};
/** Every name one building went by, for an answer that names it by another one. */
export function namesOfStadium(id: string, listed: Iterable<string>): string[] {
  return [...new Set([...listed, ...(NAMES[id] ?? []).map((n) => n.name), ...(SHORT[id] ?? [])])];
}
