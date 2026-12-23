// The 32 NFL teams' colors, for a player's podium, buzzer and score chip. Colors and city
// letters only: team logos are trademarks, so the game never shows them.
export interface TeamColors {
  code: string;
  name: string;
  primary: string;
  secondary: string;
}

export const TEAMS: TeamColors[] = [
  {code: 'ARI', name: 'Cardinals', primary: '#97233F', secondary: '#FFB612'},
  {code: 'ATL', name: 'Falcons', primary: '#A71930', secondary: '#A5ACAF'},
  {code: 'BAL', name: 'Ravens', primary: '#241773', secondary: '#9E7C0C'},
  {code: 'BUF', name: 'Bills', primary: '#00338D', secondary: '#C60C30'},
  {code: 'CAR', name: 'Panthers', primary: '#0085CA', secondary: '#BFC0BF'},
  {code: 'CHI', name: 'Bears', primary: '#0B162A', secondary: '#C83803'},
  {code: 'CIN', name: 'Bengals', primary: '#FB4F14', secondary: '#101820'},
  {code: 'CLE', name: 'Browns', primary: '#311D00', secondary: '#FF3C00'},
  {code: 'DAL', name: 'Cowboys', primary: '#003594', secondary: '#869397'},
  {code: 'DEN', name: 'Broncos', primary: '#FB4F14', secondary: '#002244'},
  {code: 'DET', name: 'Lions', primary: '#0076B6', secondary: '#B0B7BC'},
  {code: 'GB', name: 'Packers', primary: '#203731', secondary: '#FFB612'},
  {code: 'HOU', name: 'Texans', primary: '#03202F', secondary: '#A71930'},
  {code: 'IND', name: 'Colts', primary: '#002C5F', secondary: '#A2AAAD'},
  {code: 'JAX', name: 'Jaguars', primary: '#006778', secondary: '#D7A22A'},
  {code: 'KC', name: 'Chiefs', primary: '#E31837', secondary: '#FFB81C'},
  {code: 'LV', name: 'Raiders', primary: '#000000', secondary: '#A5ACAF'},
  {code: 'LAC', name: 'Chargers', primary: '#0080C6', secondary: '#FFC20E'},
  {code: 'LAR', name: 'Rams', primary: '#003594', secondary: '#FFA300'},
  {code: 'MIA', name: 'Dolphins', primary: '#008E97', secondary: '#FC4C02'},
  {code: 'MIN', name: 'Vikings', primary: '#4F2683', secondary: '#FFC62F'},
  {code: 'NE', name: 'Patriots', primary: '#002244', secondary: '#C60C30'},
  {code: 'NO', name: 'Saints', primary: '#101820', secondary: '#D3BC8D'},
  {code: 'NYG', name: 'Giants', primary: '#0B2265', secondary: '#A71930'},
  {code: 'NYJ', name: 'Jets', primary: '#125740', secondary: '#FFFFFF'},
  {code: 'PHI', name: 'Eagles', primary: '#004C54', secondary: '#A5ACAF'},
  {code: 'PIT', name: 'Steelers', primary: '#101820', secondary: '#FFB612'},
  {code: 'SF', name: '49ers', primary: '#AA0000', secondary: '#B3995D'},
  {code: 'SEA', name: 'Seahawks', primary: '#002244', secondary: '#69BE28'},
  {code: 'TB', name: 'Buccaneers', primary: '#D50A0A', secondary: '#FF7900'},
  {code: 'TEN', name: 'Titans', primary: '#0C2340', secondary: '#4B92DB'},
  {code: 'WAS', name: 'Commanders', primary: '#5A1414', secondary: '#FFB612'},
];

export const teamByCode = (code?: string | null): TeamColors | undefined => (code ? TEAMS.find((t) => t.code === code) : undefined);

/** A color that reads on the dark studio: the secondary color when the primary is too dark. */
export function brightColor(t: TeamColors): string {
  const lum = (hex: string) => {
    const n = parseInt(hex.slice(1), 16);
    return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  };
  return lum(t.primary) >= 0.3 ? t.primary : t.secondary;
}

const TEAM_KEY = 'sportsArena.myTeam';
export const savedTeam = (): string | undefined => {
  try {
    return teamByCode(localStorage.getItem(TEAM_KEY))?.code;
  } catch {
    return undefined;
  }
};
export const saveTeam = (code: string | undefined) => {
  try {
    if (code) localStorage.setItem(TEAM_KEY, code);
    else localStorage.removeItem(TEAM_KEY);
  } catch {
    /* private mode: the pick lasts this game only */
  }
};
