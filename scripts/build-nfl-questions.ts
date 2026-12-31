[... earlier output omitted: 2459 lines, 174267 characters dropped from the start ...]
    ]), p.player_name,
      pickDistractors(p.player_name, runs.slice(1, 8).map((r) => r.player_name), [], `f${y}`), ageDifficulty(y, latestDraft, 3), nameAliases(p.player_name));
  }

  // The combine's forgotten sprinters are only half the story: the fast ones who became stars are the
  // easy half. Fast for his position, so a 4.6 counts for a defensive end and not for a receiver.
  const FAST: Record<string, number> = { QB: 4.6, RB: 4.45, WR: 4.43, TE: 4.6, DL: 4.7, LB: 4.55, DB: 4.42 };
  for (const c of combine) {
    const time = num(c.forty), y = num(c.season);
    const d = c.pfr_id && c.pfr_id !== 'NA' ? draft.find((x) => x.pfr_player_id === c.pfr_id) : undefined;
    if (!d || y === 2021 || isNaN(time) || !(time <= FAST[posGroup(d.position)])) continue; // 2021 had no Combine
    if (num(d.probowls) < 2 && num(d.allpro) < 1 && d.hof !== 'TRUE') continue;
    if (combineCat.entries.some((e) => e.answer === d.pfr_player_name)) continue; // he already has the year's fastest time
    const feats = careerFeats(d);
    if (!feats.length) continue;
    const player = d.pfr_player_name, pos = posWord(d.position), wt = num(c.wt);
    const size = wt >= 225 ? ` at ${wt} pounds` : '';
    const from = d.college ? ` out of ${d.college}` : '';
    const team = nickname(teamName(d.team, num(d.season)));
    const rivals = notable.filter((x) => x !== d && posGroup(x.position) === posGroup(d.position) && Math.abs(num(x.season) - y) <= 6).map((x) => x.pfr_player_name);
    add(combineCat, `fast_${c.pfr_id}`, pick(`fast${c.pfr_id}`, [
      `This ${pos}${from} was clocked at ${time.toFixed(2)} seconds in the 40-yard dash${size} before the ${y} draft. The ${team} drafted him, and he ${joinAnd(feats)}.`,
      `The stopwatch said ${time.toFixed(2)} when this ${pos}${from} ran his 40${size} before the ${y} draft. A ${team} draft pick, he ${joinAnd(feats)}.`,
    ]), player, pickDistractors(player, shuffle(rivals, `fast${c.pfr_id}`), [], `fast${player}`), 2, nameAliases(player));
  }

  // ---- Trades of notable players ------------------------------------------
  const notableById = new Map(notable.filter((d) => d.pfr_player_id).map((d) => [d.pfr_player_id, d]));
  const tradeCat = category('blockbuster_trades', 'Trade Winds', 'Where big-name players landed in trades.');
  // Rows with a pick_season are draft picks that changed hands; the player named is whoever was
  // later picked with them, not someone who was traded. Only players traded as players count.
  const playerTrades = trades.filter((t) => !t.pick_season && !t.pick_round && t.pfr_id && notableById.has(t.pfr_id) && t.pfr_name);
  for (const t of playerTrades) {
    const y = num(t.season);
    const d = notableById.get(t.pfr_id)!;
    // Did he play for this team in one of these seasons? A stat in a game says so, or the season's roster.
    const playedFor = (code: string, seasons: number[]) => {
      if (!d.gsis_id) return true;
      const key = franchiseOfName(teamName(code, y));
      return seasons.some((s) => playedIn.has(`${d.gsis_id}|${s}|${franchise(code)}`) || rosterSeen.has(`${d.gsis_id}|${s}|${key}`)
        || (s === currentSeason && rosters.some((r) => r.gsis_id === d.gsis_id && franchise(r.team) === franchise(code))));
    };
    // A trade for a player who never suited up for his new team was undone or was a stop on the way
    // somewhere else: Terrell Owens was a Raven for twelve days in 2004 and went on to the Eagles.
    if (!playedFor(t.received, [y, y + 1])) continue;
    // The team he came from is one he played for, in any season up to the trade (Rob Gronkowski sat
    // out 2019 before the Patriots dealt him): the 49ers in Owens's case, not the Ravens.
    const upTo = Array.from({ length: Math.max(1, y - num(d.season) + 1) }, (_, i) => y - i);
    let gave = t.gave;
    if (!playedFor(gave, upTo)) {
      const before = playerTrades.find((x) => x !== t && x.pfr_id === t.pfr_id && x.season === t.season && x.received === t.gave);
      if (!before || !playedFor(before.gave, upTo)) continue;
      gave = before.gave;
    }
    const to = teamName(t.received, y), from = teamName(gave, y);
    add(tradeCat, `trade_${t.trade_id}_${t.pfr_id}`, pick(`trade${t.trade_id}${t.pfr_id}`, [
      `In ${y}, the ${from} shipped ${posWord(d.position)} ${t.pfr_name} to this team.`,
      cap(`${posWord(d.position)} ${t.pfr_name} changed addresses in ${y}, going from the ${from} to this team in a trade.`),
      `This team swung a ${y} trade with the ${from} to land ${posWord(d.position)} ${t.pfr_name}.`,
    ]), to,
      pickDistractors(to, [], teamsInSeason(y, games).filter((n) => n !== from), `tr${t.trade_id}${t.pfr_id}`), ageDifficulty(y, currentSeason, 2), teamAliases(to));
  }

  // =========================================================================
  // More kinds of column, so boards don't keep dealing the same dozen.
  // =========================================================================
  const seasonTeamRows = (s: number) =>
    [...records.entries()].filter(([k]) => k.startsWith(`${s}|`)).map(([k, r]) => ({ code: k.split('|')[1], ...r, pct: (r.w + r.t / 2) / (r.w + r.l + r.t) }));
  const clearStarter = (s: number, code: string) => {
    const qb = starterOf(s, code);
    return qb[0] && (!qb[1] || qb[1][1] < qb[0][1] - 2) ? qb[0][0] : '';
  };
  const coachesOfSeason = (s: number) => [...new Set(regGames.filter((g) => num(g.season) === s).flatMap((g) => [g.home_coach, g.away_coach]).filter(Boolean))];

  // ---- Division Champs (the eight divisions since 2002) --------------------
  const DIVISIONS: Record<string, string[]> = {
    'AFC East': ['BUF', 'MIA', 'NE', 'NYJ'], 'AFC North': ['BAL', 'CIN', 'CLE', 'PIT'], 'AFC South': ['HOU', 'IND', 'JAX', 'TEN'], 'AFC West': ['DEN', 'KC', 'LV', 'LAC'],
    'NFC East': ['DAL', 'NYG', 'PHI', 'WAS'], 'NFC North': ['CHI', 'DET', 'GB', 'MIN'], 'NFC South': ['ATL', 'CAR', 'NO', 'TB'], 'NFC West': ['ARI', 'LA', 'SF', 'SEA'],
  };
  const divCat = category('division_champs', 'Division Champs', 'Who won each division, season by season since 2002.');
  for (let s = 2002; s <= lastComplete; s++) {
    const rows = seasonTeamRows(s);
    for (const [div, codes] of Object.entries(DIVISIONS)) {
      const table = rows.filter((r) => codes.includes(franchise(r.code))).sort((a, b) => b.pct - a.pct);
      if (table.length < 4 || table[0].pct === table[1].pct) continue; // tiebreakers aren't in the data
      const champ = table[0];
      const team = teamName(champ.code, s), rec = recordText(champ);
      const qb = clearStarter(s, champ.code), coach = coachOfSeason(s, champ.code);
      const fate = playoffFate(s, champ.code);
      const rivals = table.slice(1).map((r) => teamName(r.code, s));
      const conf = rows.filter((r) => conference(r.code, s) === conference(champ.code, s)).map((r) => teamName(r.code, s));
      // The stories a standings page tells. Each has one answer, and names nobody.
      const last = table[table.length - 1], clearLast = last.pct < table[table.length - 2].pct;
      const before = s > 2002 ? seasonTeamRows(s - 1).filter((r) => codes.includes(franchise(r.code))).sort((a, b) => b.pct - a.pct) : [];
      const wasLast = before.length === 4 && before[3].pct < before[2].pct ? before[3] : null;
      const wasFirst = before.length === 4 && before[0].pct > before[1].pct ? before[0] : null;
      if (clearLast && wasFirst && franchise(wasFirst.code) === franchise(last.code)) {
        const fallen = teamName(last.code, s);
        add(divCat, `divfall_${s}_${div}`, pick(`divfall${s}${div}`, [
          `From the penthouse to the cellar: this team won the ${s - 1} ${div}, then finished last in it at ${recordText(last)} in ${s}.`,
          `The ${div} champions of ${s - 1} hit the floor in ${s}. This team went ${recordText(last)} and finished last in the division.`,
        ]), fallen, pickDistractors(fallen, table.slice(0, -1).map((r) => teamName(r.code, s)), conf, `divfall${s}${div}`), ageDifficulty(s, lastComplete, 3), teamAliases(fallen));
      }
      const next = table[1];
      if (next.pct > table[2].pct && next.w >= 10) {
        const second = teamName(next.code, s), end = playoffFate(s, next.code), out = end === 'but missed the playoffs';
        if (out || next.w >= 12) add(divCat, `divsecond_${s}_${div}`, out
          ? `${next.w === 10 ? 'Ten' : next.w === 11 ? 'Eleven' : next.w} wins weren't enough for this team in ${s}: at ${recordText(next)} it finished second in the ${div} and missed the playoffs.`
          : `This team went ${recordText(next)} in ${s} and still had to settle for second place in the ${div}.`,
          second, pickDistractors(second, table.filter((r) => r !== next).map((r) => teamName(r.code, s)), conf, `divsecond${s}${div}`), ageDifficulty(s, lastComplete, 3), teamAliases(second));
      }
      // Worst to first is the better story, so it takes the place of that season's plain clue.
      if (wasLast && franchise(wasLast.code) === franchise(champ.code)) {
        add(divCat, `divrise_${s}_${div}`, pick(`divrise${s}${div}`, [
          `Worst to first: last in the ${div} at ${recordText(wasLast)} in ${s - 1}, this team won the division at ${rec} in ${s}.`,
          `What a difference a year makes: this team went from ${recordText(wasLast)} and last place in ${s - 1} to ${div} champions in ${s}.`,
        ]), team, pickDistractors(team, rivals, conf, `divrise${s}${div}`), ageDifficulty(s, lastComplete, 2), teamAliases(team));
        continue;
      }
      add(divCat, `div_${s}_${div}`, pick(`div${s}${div}`, [
        `${qb ? `${qb} and this team` : 'This team'} went ${rec} to win the ${s} ${div}${fate ? ` ${fate}` : ''}.`,
        `The ${s} ${div} crown went to this team, ${rec}${coach ? ` under ${coach}` : ''}.`,
        `In ${s}, this team finished on top of the ${div} at ${rec}${fate ? ` ${fate}` : ''}.`,
      ]), team, pickDistractors(team, rivals, conf, `div${s}${div}`), ageDifficulty(s, lastComplete, 1), teamAliases(team));
    }
  }

  // ---- Coaching Carousel ---------------------------------------------------
  const carouselCat = category('coaching_carousel', 'Coaching Carousel', 'Head coaches hired, fired and remembered since 1999.');
  const franchises = [...new Set(regGames.flatMap((g) => [franchise(g.home_team), franchise(g.away_team)]))];
  const firstSeason = Math.min(...played.map((g) => num(g.season)));
  // The game rows start in 1999 and cannot tell a coach hired that year from one already in the job.
  // These nine were hired in 1999. Every other coach of that season had been there longer (Dennis Green
  // since 1992, Dan Reeves since 1997), so nothing is said about his start or his record.
  const hiredIn1999 = new Set(['Brian Billick', 'George Seifert', 'Dick Jauron', 'Chris Palmer', 'Ray Rhodes', 'Gunther Cunningham', 'Andy Reid', 'Mike Riley', 'Mike Holmgren']);
  // A coach who sits out up to a season and comes back has one stint (Sean Payton, suspended for 2012).
  // One who comes back years later has two (Jon Gruden's Raiders, 2001 and 2018).
  const SAT_OUT = 21;
  // The last season with a full set of regular-season games: a coach's years and wins count up to here.
  const countedTo = regularSeasonOver ? currentSeason : lastComplete;
  for (const f of franchises) {
    // Every game the franchise has played, in order, with the head coach on its sideline that day. A stint
    // runs from a coach's first game to his last, so one fired in October still coached that season.
    const line = played.filter((g) => franchise(g.home_team) === f || franchise(g.away_team) === f)
      .sort((x, y) => x.gameday.localeCompare(y.gameday))
      .map((g) => {
        const side = franchise(g.home_team) === f ? 'home' : 'away';
        return { s: num(g.season), code: g[`${side}_team`], coach: g[`${side}_coach`], type: g.game_type, diff: (num(g.home_score) - num(g.away_score)) * (side === 'home' ? 1 : -1) };
      });
    const stints: { coach: string; first: number; last: number; at: number[] }[] = [];
    line.forEach((x, i) => {
      if (!x.coach) return;
      const back = stints.filter((st) => st.coach === x.coach).pop();
      if (back && i - back.last - 1 <= SAT_OUT) { back.last = i; back.at.push(i); }
      else stints.push({ coach: x.coach, first: i, last: i, at: [i] });
    });
    const opener = (i: number) => i === 0 || line[i - 1].s !== line[i].s;
    const finale = (i: number) => i === line.length - 1 || line[i + 1].s !== line[i].s;
    // An interim never opened a season, or did not last nine games (Aaron Kromer, six games for Sean Payton).
    const interim = (st: typeof stints[number]) => st.at.length < 9 || !st.at.some(opener);
    const stintAt = (i: number) => stints.find((st) => st.at.includes(i));
    for (const st of stints) {
      const mine = st.at.map((i) => line[i]);
      const from = mine[0].s, to = mine[mine.length - 1].s;
      // Nobody has followed him yet. That makes him the coach today while the regular season is on; from its
      // end until the team's next opener he may be gone, so the clue must be true either way.
      const open = st.last === line.length - 1 && to >= lastComplete;
      const inJob = open && to === currentSeason && seasonOn && !regularSeasonOver;
      // An open stint is told through the last finished season (in January, the last regular season: its
      // playoffs are still being played). One that is over counts every game.
      const counted = !open ? mine : mine.filter((x) => x.s <= countedTo && (!regularSeasonOver || x.s < currentSeason || x.type === 'REG'));
      const years = new Set(counted.map((x) => x.s)).size;
      const rec = { w: 0, l: 0, t: 0 };
      for (const x of counted) if (x.type === 'REG') x.diff > 0 ? rec.w++ : x.diff < 0 ? rec.l++ : rec.t++;
      const trips = new Set(counted.filter((x) => x.type !== 'REG').map((x) => x.s)).size;
      const rings = counted.filter((x) => x.type === 'SB' && x.diff > 0).length;
      const first = teamName(mine[0].code, from), team = teamName(mine[mine.length - 1].code, to), nickN = nickname(team);
      // A stint that spans a move or a new name is told by what stayed the same: "the Raiders" for
      // Oakland and Las Vegas, "Washington" for the Football Team and the Commanders.
      const theNick = nickname(first) === nickN ? `the ${nickN}` : team.slice(0, -nickN.length).trim();
      const theTeam = first === team ? `the ${team}` : theNick;
      const ring = rings ? ` and ${rings === 1 ? 'a Super Bowl title' : `${rings} Super Bowl titles`}` : '';
      const tripText = `${trips === 0 ? 'no' : trips} playoff ${trips === 1 ? 'trip' : 'trips'}`;
      const midEnd = !open && !finale(st.last);
      const openStart = from === firstSeason && !(firstSeason === 1999 && hiredIn1999.has(st.coach));
      const coaches = [...new Set([...coachesOfSeason(from), ...coachesOfSeason(Math.min(to, lastComplete))])];
      const teams = teamsInSeason(Math.min(to, lastComplete), games);
      const coachDiff = 2 + (years >= 8 ? 0 : years >= 5 ? 1 : 2);
      const teamDiff = ageDifficulty(to, currentSeason, 2 + (years >= 6 ? 0 : 1));
      const names = [...new Set([...teamAliases(team), ...teamAliases(first)])];
      const until = midEnd ? `until partway through the ${to} season` : `through the ${to} season`;
      const ask = (clues: string[]) => add(carouselCat, `stint_${f}_${st.coach}_${from}`, pick(`stint${f}${st.coach}`, clues), st.coach,
        pickDistractors(st.coach, [], coaches, `stint${f}${st.coach}`), coachDiff, nameAliases(st.coach));
      const askTeam = (clues: string[]) => add(carouselCat, `stintteam_${f}_${st.coach}_${from}`, pick(`stintt${f}${st.coach}`, clues), team,
        pickDistractors(team, [], teams, `stintt${f}${st.coach}`), teamDiff, names);
      if (years >= 3 && open && !inJob && !openStart) {
        // In January the playoff trips are left out: a team with a bye has made it but has no game yet.
        const won = regularSeasonOver
          ? `${rec.w} wins${rings ? ` and ${rings === 1 ? 'a Super Bowl title' : `${rings} Super Bowl titles`}` : ''}`
          : `${rec.w} wins${ring ? ', ' : ' and '}${tripText}${ring}`;
        const upTo = regularSeasonOver ? `the ${countedTo} regular season` : `the ${countedTo} season`;
        ask([
          `He took over ${theNick.startsWith('the ') ? `${theNick} sideline` : `the sideline for ${theNick}`} in ${from}, and had ${won} there through ${upTo}.`,
          `Hired in ${from} as head coach of the ${team}, he had ${won} with them through ${upTo}.`,
        ]);
      } else if (years >= 3 && inJob && !openStart) {
        ask([
          `He has run ${theNick.startsWith('the ') ? `${theNick} sideline` : `the sideline for ${theNick}`} since ${from}, with ${rec.w} wins${ring ? ', ' : ' and '}${tripText}${ring} through ${lastComplete}.`,
          `Hired in ${from}, he is still the head coach of the ${team}, with ${tripText}${ring} so far.`,
        ]);
      } else if (years >= 3 && !open && openStart) {
        ask([
          `He was the head coach of ${theTeam} ${until}.`,
          `His time as head coach of ${theTeam} ended ${midEnd ? `partway through the ${to} season` : `after the ${to} season`}.`,
        ]);
        askTeam([
          `${st.coach} was this team's head coach ${until}.`,
          `${st.coach} coached his last game for this team ${midEnd ? `partway through the ${to} season` : `at the end of the ${to} season`}.`,
        ]);
      } else if (years >= 3 && !open) {
        const span = `from ${from} to ${to}`;
        ask([
          `He was the head coach of ${theTeam} ${span}, going ${recordText(rec)} with ${tripText}${ring}.`,
          `${cap(theNick)} went ${recordText(rec)} with him as head coach ${span}, with ${tripText}${ring}.`,
        ]);
        askTeam([
          `${st.coach} was this team's head coach ${span}.`,
          // True of a second stint too: Washington gave Joe Gibbs 12 seasons before the 4 that began in 2004.
          `In ${from}, this team handed its head coaching job to ${st.coach}, who kept it ${until}.`,
        ]);
      }
      // The handoff: who took over from whom. Interims on either side are skipped.
      if (interim(st) || st.first === 0 || from > countedTo) continue;
      let prev = stintAt(st.first - 1), between = false;
      while (prev && interim(prev) && prev.first > 0) { prev = stintAt(prev.first - 1); between = true; }
      if (!prev || interim(prev) || prev.coach === st.coach) continue;
      const left = line[prev.last].s, hiredBy = nickname(first), leftBy = nickname(teamName(line[prev.last].code, left));
      const handoff = !between
        ? [
          `He took over the ${hiredBy} in ${from}, replacing ${prev.coach}.`,
          `When the ${hiredBy} moved on from ${prev.coach}, they handed the job to this coach in ${from}.`,
        ]
        // An interim finished the season in between (Bill Callahan after Jay Gruden in 2019).
        : left === from - 1 && !finale(prev.last) && opener(st.first) ? [
          `After parting ways with ${prev.coach} during the ${left} season, the ${leftBy} hired this coach for ${from}.`,
          `The ${leftBy} finished the ${left} season with an interim in place of ${prev.coach}, then handed the job to this coach in ${from}.`,
        ] : [];
      if (handoff.length) add(carouselCat, `hired_${f}_${st.coach}_${from}`, pick(`hired${f}${st.coach}`, handoff), st.coach,
        pickDistractors(st.coach, [], coachesOfSeason(from), `hired${f}${st.coach}`), ageDifficulty(from, currentSeason, 3), nameAliases(st.coach));
    }
  }

  // ---- Defense Wins Championships -----------------------------------------
  const defCat = category('defense_wins', 'Defense Wins Championships', 'Sack artists, ball hawks and the stingiest defenses of each season.');
  const defDefs = [
    { col: 'def_sacks', gap: SACK_LEAD, base: 2, clues: (who: string, v: string, s: number) => [`This ${who} led the NFL with ${v} sacks in ${s}.`, `Quarterbacks saw far too much of this ${who} in ${s}: ${v} sacks, the most in the NFL.`] },
    { col: 'def_interceptions', gap: PICK_LEAD, base: 3, clues: (who: string, _: string, s: number) => [`This ${who} led the NFL in interceptions in ${s}.`, `This ${who} was the league's top ball hawk in ${s}: nobody picked off more passes.`] },
    { col: 'def_fumbles_forced', gap: COUNT_LEAD, base: 4, clues: (who: string, _: string, s: number) => [`This ${who} led the NFL in forced fumbles in ${s}.`, `Ball carriers beware: nobody in the NFL punched out more fumbles in ${s} than this ${who}.`] },
  ];
  for (const [s, rows] of statsBySeason) {
    if (!rows.length || s > lastComplete) continue;
    for (const d of defDefs) {
      const top = leaders(rows.filter((r) => r.player_display_name && r.position), (r) => num(r[d.col]), d.gap);
      if (!top) continue;
      const leader = top[0].player_display_name;
      if (shortRival(top, d.col, s)) continue;
      // Half a sack either way is common between this source and the record book.
      const v = roughSacks(num(top[0][d.col]));
      const what = d.col === 'def_sacks' ? 'sacks' : d.col === 'def_interceptions' ? 'interceptions' : 'forced fumbles';
      const who = whoTag(top[0], s, d.col === 'def_sacks');
      add(defCat, `deflead_${s}_${d.col}`, isShort(top[0], s) ? `This ${who} led the NFL in ${what} in ${s}.` : pick(`def${s}${d.col}`, d.clues(who, v, s)), leader,
        pickDistractors(leader, top.slice(1, 8).map((r) => r.player_display_name), [], `def${s}${d.col}`), ageDifficulty(s, lastComplete, d.base), nameAliases(leader));
    }
    // The stingiest defense: fewest points allowed.
    const allowed = new Map<string, number>();
    for (const g of regGames.filter((g) => num(g.season) === s)) {
      allowed.set(g.home_team, (allowed.get(g.home_team) ?? 0) + num(g.away_score));
      allowed.set(g.away_team, (allowed.get(g.away_team) ?? 0) + num(g.home_score));
    }
    const stingy = [...allowed.entries()].sort((a, b) => a[1] - b[1]);
    if (stingy.length > 8 && stingy[0][1] < stingy[1][1]) {
      const [code, pts] = stingy[0];
      const team = teamName(code, s), coach = coachOfSeason(s, code), fate = playoffFate(s, code);
      add(defCat, `stingy_${s}`, pick(`stingy${s}`, [
        `This team's defense allowed just ${pts} points in ${s}, the fewest in the NFL${fate ? `, ${fate.replace(/^(and|but) /, (m) => (m === 'and ' ? 'and it ' : 'but it '))}` : ''}.`,
        `No defense was stingier in ${s} than this team's, which gave up only ${pts} points all season${coach ? ` under ${coach}` : ''}.`,
      ]), team, pickDistractors(team, stingy.slice(1, 8).map(([c]) => teamName(c, s)), [], `stingy${s}`), ageDifficulty(s, lastComplete, 2), teamAliases(team));
    }
  }

  // ---- Rookie Report -------------------------------------------------------
  const rookieCat = category('rookie_report', 'Rookie Report', 'First-year players who made a splash right away.');
  const rookieDefs: { col: string; min: number; line: (r: Row) => string }[] = [
    { col: 'passing_yards', min: 2200, line: (r) => `threw for ${roughYards(num(r.passing_yards))} yards and ${num(r.passing_tds)} touchdowns` },
    { col: 'rushing_yards', min: 800, line: (r) => `ran for ${roughYards(num(r.rushing_yards))} yards and ${num(r.rushing_tds)} touchdowns` },
    { col: 'receiving_yards', min: 800, line: (r) => `caught ${num(r.receptions)} passes for ${roughYards(num(r.receiving_yards))} yards` },
    { col: 'def_sacks', min: 8, line: (r) => `racked up ${roughSacks(num(r.def_sacks))} sacks` },
    { col: 'def_interceptions', min: 5, line: (r) => `picked off ${num(r.def_interceptions)} passes` },
  ];
  const rookieLines: { y: number; d: Row; r: Row; def: (typeof rookieDefs)[number] }[] = [];
  for (let y = 1999; y <= lastComplete; y++) {
    const byId = new Map((statsBySeason.get(y) ?? []).map((r) => [r.player_id, r]));
    const rookies = picksBy(y).filter((d) => d.gsis_id && byId.has(d.gsis_id)).map((d) => ({ d, r: byId.get(d.gsis_id)! })).filter((x) => !isShort(x.r, y));
    for (const def of rookieDefs) {
      rookies.filter((x) => num(x.r[def.col]) >= def.min).sort((a, b) => num(b.r[def.col]) - num(a.r[def.col])).slice(0, 2)
        .forEach((x) => rookieLines.push({ y, ...x, def }));
    }
  }
  for (const { y, d, r, def } of rookieLines) {
    const player = d.pfr_player_name;
    const slot = draftSlot(num(d.round), num(d.pick));
    const from = d.college ? ` out of ${d.college}` : '';
    const peers = rookieLines.filter((x) => x.d !== d && posGroup(x.d.position) === posGroup(d.position) && Math.abs(x.y - y) <= 4).map((x) => x.d.pfr_player_name);
    const classmates = picksBy(y).filter((x) => x !== d && posGroup(x.position) === posGroup(d.position) && num(x.round) <= 3).map((x) => x.pfr_player_name);
    add(rookieCat, `rookie_${y}_${def.col}_${d.pfr_player_id || player}`, pick(`rookie${y}${player}`, [
      `${cap(slot)}${from}, this ${whoTag(r, y, def.col === 'def_sacks')} ${def.line(r)} as a rookie in ${y}.`,
      `As a rookie in ${y}, this ${whoTag(r, y, def.col === 'def_sacks')} ${def.line(r)}. He had been ${slot}${from}.`,
    ]), player, pickDistractors(player, [...new Set(peers)].slice(0, 4), classmates, `rookie${y}${player}`), ageDifficulty(y, lastComplete, 2), nameAliases(player));
  }

  // ---- Fantasy Studs -------------------------------------------------------
  const fantasyCat = category('fantasy_studs', 'Fantasy Studs', 'The players who won fantasy football leagues, season by season.');
  const rawFantasyLine = (r: Row) => {
    const n = (k: string) => num(r[k]) || 0;
    if (r.position === 'QB') return `${roughYards(n('passing_yards'))} passing yards and ${n('passing_tds') + n('rushing_tds')} total touchdowns`;
    if (r.position === 'RB') return `${roughYards(n('rushing_yards') + n('receiving_yards'))} yards from scrimmage and ${n('rushing_tds') + n('receiving_tds')} touchdowns`;
    return `${n('receptions')} catches for ${roughYards(n('receiving_yards'))} yards and ${n('receiving_tds')} touchdowns`;
  };
  const fantasyLine = (r: Row) => rawFantasyLine(r).replace(/(^|[^0-9,])1 touchdowns/g, '$1' + '1 touchdown').replace(/^1 catches/,'1 catch');
  const posPlural: Record<string, string> = { QB: 'quarterbacks', RB: 'running backs', WR: 'receivers', TE: 'tight ends' };
  for (const [s, rows] of statsBySeason) {
    if (!rows.length || s > lastComplete) continue;
    for (const pos of ['QB', 'RB', 'WR', 'TE']) {
      const ranked = rows.filter((r) => r.position === pos && num(r.fantasy_points_ppr) > 0).sort((a, b) => num(b.fantasy_points_ppr) - num(a.fantasy_points_ppr));
      if (ranked.length < 8 || num(ranked[0].fantasy_points_ppr) - num(ranked[1].fantasy_points_ppr) < 1) continue;
      const names = ranked.slice(0, 10).map((r) => r.player_display_name);
      const [first, second] = ranked;
      // A team whose stats are missing a game: its player's line is not quoted, and a rival of his
      // within one big game (40 points) of the top might really be ahead.
      const pts = (r: Row) => num(r.fantasy_points_ppr);
      const closeShort = (of: Row, from: number) => ranked.slice(from, from + 4).some((r) => isShort(r, s) && pts(of) - pts(r) <= 40);
      if (!closeShort(first, 1)) add(fantasyCat, `fantasy_${s}_${pos}_1`, isShort(first, s)
        ? `Fantasy managers who drafted this ${whoTag(first, s)} in ${s} cashed in: nobody at his position scored more.`
        : pick(`fan${s}${pos}`, [
        `Fantasy managers who drafted this ${whoTag(first, s)} in ${s} cashed in: nobody at his position scored more, thanks to ${fantasyLine(first)}.`,
        `The No. 1 fantasy ${posWord(pos)} of ${s} ${whoTag(first, s) === posWord(pos) ? '' : `played for the ${whoTag(first, s).slice(0, -posWord(pos).length - 1)} and `}put up ${fantasyLine(first)}.`,
      ]), first.player_display_name, pickDistractors(first.player_display_name, names.slice(1, 8), [], `fan${s}${pos}`),
        ageDifficulty(s, lastComplete, pos === 'TE' ? 2 : 1), nameAliases(first.player_display_name));
      if (num(second.fantasy_points_ppr) - num(ranked[2].fantasy_points_ppr) >= 1 && !isShort(first, s) && !isShort(second, s) && !closeShort(second, 2)) add(fantasyCat, `fantasy_${s}_${pos}_2`,
        `Only ${first.player_display_name} scored more fantasy points at the position in ${s} than this ${whoTag(second, s)}. His line: ${fantasyLine(second)}.`,
        second.player_display_name, pickDistractors(second.player_display_name, names.filter((n) => n !== second.player_display_name).slice(1, 8), [], `fan2${s}${pos}`),
        ageDifficulty(s, lastComplete, pos === 'TE' ? 3 : 2), nameAliases(second.player_display_name));
    }
  }

  // ---- Suitcase Club -------------------------------------------------------
  const suitCat = category('suitcase_club', 'Suitcase Club', 'Well-traveled players, and the strange uniforms stars finished in.');
  // (a) Journeymen: five or more teams, from each season's stats since 1999.
  const travels = new Map<string, { name: string; pos: string; stops: { s: number; team: string }[]; pts: number }>();
  for (const [s, rows] of statsBySeason) {
    if (s > lastComplete) continue;
    for (const r of rows) {
      const code = r.recent_team;
      if (!code || !r.player_id) continue;
      let team = '';
      try { team = nickname(teamName(code, s)); } catch { continue; }
      if (team === 'Football Team' || team === 'Redskins') team = 'Washington';
      const t = travels.get(r.player_id) ?? { name: r.player_display_name, pos: r.position, stops: [], pts: 0 };
      t.stops.push({ s, team });
      t.pts += num(r.fantasy_points_ppr) || 0;
      travels.set(r.player_id, t);
    }
  }
  const journeymen = [...travels.values()]
    .map((t) => ({ ...t, teams: [...new Set(t.stops.sort((a, b) => a.s - b.s).map((x) => x.team))] }))
    .filter((t) => t.teams.length >= 5 && t.pts >= 1000 && ['QB', 'RB', 'WR', 'TE'].includes(t.pos));
  for (const t of journeymen) {
    const y1 = t.stops[0].s, y2 = t.stops[t.stops.length - 1].s;
    const list = joinAnd(t.teams.map((n) => (n === 'Washington' ? n : `the ${n}`))).replace(/^the /, '');
    const peers = journeymen.filter((x) => x !== t && x.pos === t.pos).map((x) => x.name);
    add(suitCat, `suitcase_${t.name}_${y1}`, pick(`suit${t.name}`, [
      `This ${posWord(t.pos)} kept a bag packed: between ${y1} and ${y2}, his stops included the ${list}.`,
      `The ${list} all had this well-traveled ${posWord(t.pos)} on the roster between ${y1} and ${y2}.`,
    ]), t.name, pickDistractors(t.name, shuffle(peers, `suit${t.name}`).slice(0, 7), [], `suit${t.name}`), 3, nameAliases(t.name));
  }
  const codesIn = new Map<number, string[]>();
  for (const g of regGames) codesIn.set(num(g.season), [...new Set([...(codesIn.get(num(g.season)) ?? []), g.home_team, g.away_team])]);
  // (a2) The same surprise the other way round, for the greats: the uniform is in the clue and the star
  // is the answer (Favre as a Viking, Rice as a Seahawk). He played for that team: he has a stat there,
  // or before 1999, it is the team of his last game.
  const seasonsAway = new Map<string, { s: number; code: string }[]>();
  for (const k of playedIn) {
    const [id, s, code] = k.split('|');
    if (Number(s) <= lastComplete) seasonsAway.set(id, [...(seasonsAway.get(id) ?? []), { s: Number(s), code }]);
  }
  /** "the Rams", or what stayed the same when the name changed during his stay: "Washington", "Oilers and Titans". */
  const homeNames = (key: string, worn: string[]) => (worn.length === 1 ? worn[0] : key === 'Washington' ? 'Washington' : joinAnd(worn));
  const greats = notable.filter((d) => d.gsis_id && seasonsWith.has(d.gsis_id) && posGroup(d.position) !== 'OL' && (d.hof === 'TRUE' || num(d.probowls) >= 5)
    && (grader.fameOf(d.pfr_player_name, { team: nickname(teamName(d.team, num(d.season))) }) ?? 3) <= 1);
  for (const d of greats) {
    const ranked = [...seasonsWith.get(d.gsis_id)!.entries()].sort((a, b) => b[1].n - a[1].n);
    const [homeKey, home] = ranked[0];
    if (home.n < 6 || (ranked[1] && ranked[1][1].n > home.n - 4)) continue;
    const to = num(d.to);
    const lastRows = to >= ROSTER_FROM && to < 1999 ? [...new Set(pastRosters[to - ROSTER_FROM].filter((r) => r.gsis_id === d.gsis_id && r.team).map((r) => r.team))] : [];
    const away = [...(seasonsAway.get(d.gsis_id) ?? []), ...(lastRows.length === 1 ? [{ s: to, code: lastRows[0] }] : [])]
      .map(({ s, code }) => ({ s, team: teamName(codesIn.get(s)?.find((c) => franchise(c) === franchise(code)) ?? code, s) }))
      .filter((x) => franchiseOfName(x.team) !== homeKey).sort((a, b) => b.s - a.s);
    if (!away.length) continue;
    const other = nickname(away[0].team), years = away.filter((x) => nickname(x.team) === other).map((x) => x.s).reverse();
    // Five seasons as a Chief is no surprise (Marcus Allen); before 1999 only the rosters can count them.
    if (Math.max(years.length, seasonsWith.get(d.gsis_id)!.get(franchiseOfName(away[0].team))?.n ?? 0) > 3) continue;
    const when = years.length === 1 || to < 1999 ? `${years[years.length - 1]}` : joinAnd(years.map(String));
    const player = d.pfr_player_name, pos = posWord(d.position);
    const label = d.hof === 'TRUE' ? `Hall of Fame ${pos}` : `${times(num(d.probowls), 'Pro Bowl')} ${pos}`;
    const names = homeNames(homeKey, [...home.worn.keys()]);
    const wore = other === 'Football Team' ? 'Washington' : other;
    add(suitCat, `wrongshirt_${d.pfr_player_id || player}`, pick(`wrongshirt${player}`, [
      `He never looked right in ${wore} colors, but this ${label}, a longtime ${names} star, wore them in ${when}.`,
      `Fans picture this ${label} in a ${names} uniform. In ${when} he was wearing ${wore} colors instead.`,
      `This ${label} is remembered with ${names === 'Washington' ? names : `the ${names}`}, but in ${when} you had to look for him on the ${wore === 'Washington' ? 'Washington' : wore} roster.`,
    ]), player, pickDistractors(player, shuffle(greats.filter((x) => x !== d && posGroup(x.position) === posGroup(d.position) && Math.abs(num(x.season) - num(d.season)) <= 10).map((x) => x.pfr_player_name), `ws${player}`), [], `wrongshirt${player}`), 2, nameAliases(player));
  }
  // (b) Strange uniforms: a longtime star's final season, spent somewhere else.
  // The year is the last season he played a game, and the team the one he played it for. A roster alone
  // proves neither: Ronnie Lott (Chiefs, 1995) and Kyle Long (Chiefs, 2021) signed and never played.
  const stillActive = new Set(rosters.map((r) => r.gsis_id));
  for (const d of notable) {
    const m = d.gsis_id ? seasonsWith.get(d.gsis_id) : undefined;
    const lastS = num(d.to);
    if (!m || !lastS || lastS < ROSTER_FROM || lastS >= lastComplete || stillActive.has(d.gsis_id)) continue;
    // "2-time Pro Bowl running back Joe Morris finished with this team" is a question nobody can answer.
    if (d.hof !== 'TRUE' && num(d.probowls) < (posGroup(d.position) === 'OL' ? 5 : 4)) continue;
    // Season stats name the team he last played for (1999 on, and not for most linemen). Without them,
    // that season's roster does, when it lists him with one team only.
    const statCode = statsBySeason.get(lastS)?.find((r) => r.player_id === d.gsis_id)?.recent_team;
    const listed = [...new Set(pastRosters[lastS - ROSTER_FROM].filter((r) => r.gsis_id === d.gsis_id && r.team).map((r) => r.team))];
    // Stats call a moved team by today's code in every season; the game rows know what it was then.
    const code = statCode ? codesIn.get(lastS)?.find((c) => franchise(c) === franchise(statCode)) ?? statCode : listed.length === 1 ? listed[0] : '';
    if (!code) continue;
    const finalTeam = teamName(code, lastS);
    const ranked = [...m.entries()].sort((a, b) => b[1].n - a[1].n);
    const [homeKey, home] = ranked[0];
    const seasons = home.n;
    if (seasons < 7 || franchiseOfName(finalTeam) === homeKey || (ranked[1] && ranked[1][1].n >= seasons - 2)) continue;
    const spent = m.get(franchiseOfName(finalTeam))?.n ?? 0;
    if (spent < 1 || spent > 2) continue; // a short last stop is the surprise, and the rosters must know of it
    // "The Rams", or what stayed the same when the name changed during his stay ("Washington", "the Oilers and Titans").
    const worn = [...home.worn.keys()];
    const homeName = homeNames(homeKey, worn);
    const theHome = homeName === 'Washington' ? homeName : `the ${homeName}`;
    // The count is only said when the rosters cover his whole career, give or take a season out of the game.
    const covered = new Set([...rosterSeen].filter((k) => k.startsWith(`${d.gsis_id}|`)).map((k) => k.split('|')[1])).size >= lastS - num(d.season);
    const player = d.pfr_player_name, pos = posWord(d.position);
    const label = d.hof === 'TRUE' ? `Hall of Fame ${pos}` : num(d.probowls) === 1 ? `Pro Bowl ${pos}` : `${times(num(d.probowls), 'Pro Bowl')} ${pos}`;
    add(suitCat, `laststop_${d.pfr_player_id || player}`, pick(`laststop${player}`, covered ? [
      `After ${seasons} seasons with ${theHome}, ${label} ${player} played his final season, ${lastS}, in this team's uniform.`,
      `It still looks strange: ${label} ${player}, a ${homeName} mainstay for ${seasons} seasons, finished his career in ${lastS} with this team.`,
    ] : [
      `After making his name with ${theHome}, ${label} ${player} played his final season, ${lastS}, in this team's uniform.`,
      `It still looks strange: ${label} ${player}, a longtime ${homeName} mainstay, finished his career in ${lastS} with this team.`,
    ]), finalTeam, pickDistractors(finalTeam, [], teamsInSeason(Math.max(1999, lastS), games), `laststop${player}`), 3, teamAliases(finalTeam));
  }

  // ---- Common Thread -------------------------------------------------------
  const threadCat = category('common_thread', 'Common Thread', 'Three stars with one thing in common.');
  const starValue = (d: Row) => (num(d.w_av) || 0) + (d.hof === 'TRUE' ? 40 : 0);
  const trioNames = (t: Row[]) => `${t[0].pfr_player_name}, ${t[1].pfr_player_name} and ${t[2].pfr_player_name}`;
  // Same school.
  const bySchool = new Map<string, Row[]>();
  for (const d of notable) if (d.college) bySchool.set(d.college, [...(bySchool.get(d.college) ?? []), d]);
  for (const [school, list] of bySchool) {
    const best = [...list].sort((a, b) => starValue(b) - starValue(a));
    for (let i = 0; i + 2 < best.length && i < 9; i += 3) {
      const trio = best.slice(i, i + 3);
      add(threadCat, `thread_school_${school}_${i}`, pick(`ths${school}${i}`, [
        `${trioNames(trio)} all played their college ball at this school.`,
        `The common thread for ${trioNames(trio)} is this school, where each of them starred before the NFL.`,
      ]), school, pickDistractors(school, [], allColleges, `ths${school}${i}`), 2 + i / 3, [school]);
    }
  }
  // Drafted by the same team within a few years.
  const byDraftTeam = new Map<string, Row[]>();
  for (const d of notable) byDraftTeam.set(franchise(d.team), [...(byDraftTeam.get(franchise(d.team)) ?? []), d]);
  for (const [f, list] of byDraftTeam) {
    const inOrder = [...list].filter((d) => starValue(d) >= 45).sort((a, b) => num(a.season) - num(b.season));
    let made = 0;
    for (let i = 0; i + 2 < inOrder.length && made < 5; i += 3) {
      const trio = inOrder.slice(i, i + 3);
      if (num(trio[2].season) - num(trio[0].season) > 8) { i -= 2; continue; }
      let team = '';
      try { team = teamName(trio[2].team, num(trio[2].season)); } catch { continue; }
      const text = trio.map((d) => `${d.pfr_player_name} in ${d.season}`);
      add(threadCat, `thread_team_${f}_${trio[0].pfr_player_id}`, pick(`tht${f}${i}`, [
        `This team's draft room hit on ${text[0]}, ${text[1]} and ${text[2]}.`,
        `${trioNames(trio)} were all drafted by this team, between ${trio[0].season} and ${trio[2].season}.`,
      ]), team, pickDistractors(team, [], teamsByYear(num(trio[2].season)), `tht${f}${i}`), ageDifficulty(num(trio[2].season), latestDraft, 2), teamAliases(team));
      made++;
    }
  }
  // The same first round.
  for (let y = 1980; y <= latestDraft - 4; y++) {
    const firsts = picksBy(y).filter((d) => num(d.round) === 1 && starValue(d) >= 60).sort((a, b) => starValue(b) - starValue(a)).slice(0, 3);
    if (firsts.length < 3) continue;
    const years = [1, -1, 2, -2, 3, -3, 4].map((k) => String(y + k));
    add(threadCat, `thread_class_${y}`, pick(`thc${y}`, [
      `${trioNames(firsts)} were all first-round picks in this year's draft.`,
      `One first round produced ${trioNames(firsts)}. It was the draft of this year.`,
    ]), String(y), pickDistractors(String(y), years, [], `thc${y}`), 4);
  }

  // ---- Frozen Tundra -------------------------------------------------------
  const coldCat = category('frozen_tundra', 'Frozen Tundra', 'The coldest games of the last 25 years.');
  /** Who won the game behind each clue, and how much the game is worth keeping. */
  const coldWinner = new Map<string, { team: string; worth: number }>();
  const deepCold = new Set<string>();
  const COLD_TOWNS = new Set(['GB', 'CHI', 'BUF', 'NE', 'KC', 'CLE', 'PIT', 'DEN', 'MIN', 'CIN', 'NYG', 'NYJ', 'PHI', 'BAL', 'WAS', 'IND', 'DET', 'SEA', 'TEN']);
  for (const g of played.filter((g) => !isNaN(num(g.temp)) && num(g.temp) <= 20 && (g.roof === 'outdoors' || g.roof === 'open') && g.home_score !== g.away_score)) {
    const s = num(g.season), t = num(g.temp);
    const cold = t < 0 ? `${-t} below zero` : t === 0 ? 'zero degrees' : t === 1 ? '1 degree' : `${t} degrees`;
    const coldAdj = t < 0 ? `${-t}-below-zero` : t === 0 ? 'zero-degree' : `${t}-degree`;
    const homeWon = num(g.home_score) > num(g.away_score);
    const [w, l] = homeWon ? ['home', 'away'] as const : ['away', 'home'] as const;
    const winner = name(g, w), loser = name(g, l);
    const hi = num(g[`${w}_score`]), lo = num(g[`${l}_score`]);
    const qb = g[`${w}_qb_name`];
    const when = g.game_type === 'REG' ? `Week ${num(g.week)} of ${s}` : theRound(g);
    const chilly = [...new Set(games.filter((x) => num(x.season) === s).map((x) => x.home_team))].filter((c) => COLD_TOWNS.has(c)).map((c) => teamName(c, s)).filter((n) => n !== loser);
    const big = g.game_type !== 'REG';
    // The clue names the losing quarterback: the winner's would give the team away.
    const beaten = `${g[`${l}_qb_name`] ? `${g[`${l}_qb_name`]} and ` : ''}the ${nickname(loser)}`;
    const before = coldCat.entries.length;
    add(coldCat, `cold_${g.game_id}`, pick(`cold${g.game_id}`, [
      `It was ${cold} at kickoff when this team beat ${beaten} ${hi}-${lo} ${homeWon ? 'at home' : 'on the road'} in ${when}.`,
      `In ${when}, this team won a ${coldAdj} deep freeze, beating ${beaten} ${hi}-${lo} ${homeWon ? 'at home' : 'on the road'}.`,
    ]), winner, pickDistractors(winner, [], chilly.concat(teamsInSeason(s, games).filter((n) => n !== loser)), `cold${g.game_id}`), ageDifficulty(s, currentSeason, big ? 1 : 3), teamAliases(winner));
    if (qb && (big || t <= 10)) {
      const qbs = [...new Set(regGames.filter((x) => num(x.season) === s).flatMap((x) => [x.home_qb_name, x.away_qb_name]).filter(Boolean))];
      // And not his team: the stadium is only named when he was the visitor.
      const where = homeWon ? ' in front of his home fans' : g.stadium ? ` at ${theStadium(stadiumIn(g.stadium, s))}` : '';
      add(coldCat, `coldqb_${g.game_id}`, pick(`coldqb${g.game_id}`, [
        `He kept his hands warm: in ${coldAdj} cold, this quarterback beat ${beaten} ${hi}-${lo}${where} in ${when}.`,
        `This quarterback could see his breath in ${when}: it was ${cold} when he beat ${beaten} ${hi}-${lo}${where}.`,
        `In ${when}, this quarterback beat ${beaten} ${hi}-${lo}${where}. It was ${cold} at kickoff.`,
      ]), qb, pickDistractors(qb, [], qbs.filter((q) => q !== g[`${l}_qb_name`]), `coldq${g.game_id}`), ageDifficulty(s, currentSeason, big ? 2 : 3), nameAliases(qb));
    }
    // Deep cuts: the quarterback on the losing side of an older, very cold game.
    const loseQb = g[`${l}_qb_name`];
    if (loseQb && s <= currentSeason - 4 && deepCold.size < 40 && parseInt(hashId(g.game_id).slice(-2), 16) % 3 === 0) {
      const qbs = [...new Set(regGames.filter((x) => num(x.season) === s).flatMap((x) => [x.home_qb_name, x.away_qb_name]).filter(Boolean))];
      const key = `deep_cold_${g.game_id}_${s}`;
      const clue = `In ${when}, it was ${cold} when this quarterback started for the losing side against the ${winner}, ${hi}-${lo}.`;
      if (grader.grade({ categoryId: coldCat.id, key, clue, answer: loseQb, base: 5 }).level === 5) {
        const n = coldCat.entries.length;
        add(coldCat, key, clue, loseQb, pickDistractors(loseQb, [], qbs.filter((q) => q !== qb), key), 5, nameAliases(loseQb), 'person');
        for (const e of coldCat.entries.slice(n)) deepCold.add(e.id);
      }
    }
    for (const e of coldCat.entries.slice(before)) coldWinner.set(e.id, { team: franchise(g[`${w}_team`]), worth: (big ? 100 : 0) + (s - 1999) - t / 2 });
  }
  // Green Bay wins in the cold every winter: no team may be behind more than a tenth of the answers.
  for (;;) {
    const count = new Map<string, number>();
    for (const e of coldCat.entries) count.set(coldWinner.get(e.id)!.team, (count.get(coldWinner.get(e.id)!.team) ?? 0) + 1);
    const [team, n] = [...count].sort((a, b) => b[1] - a[1])[0] ?? ['', 0];
    if (n < 5 || n < coldCat.entries.length * 0.1) break;
    const least = coldCat.entries.filter((e) => coldWinner.get(e.id)!.team === team).reduce((a, b) => (coldWinner.get(b.id)!.worth < coldWinner.get(a.id)!.worth ? b : a));
    coldCat.entries.splice(coldCat.entries.indexOf(least), 1);
  }

  // ---- Show Me the Money ---------------------------------------------------
  const moneyCat = category('show_me_the_money', 'Show Me the Money', 'The biggest contracts in the game, and who signed them.');
  const OTC_POSITIONS: Record<string, string> = {
    QB: 'quarterback', RB: 'running back', FB: 'fullback', WR: 'receiver', TE: 'tight end', LT: 'tackle', RT: 'tackle', LG: 'guard', RG: 'guard', C: 'center',
    ED: 'edge rusher', IDL: 'defensive tackle', LB: 'linebacker', CB: 'cornerback', S: 'safety', K: 'kicker', P: 'punter',
  };
  // The file used to give money in dollars ("275000000") and now gives it in millions ("275", "146.51").
  // Both are read: no contract is worth 100,000 million dollars, so the biggest number in the file says which it is.
  const moneyUnit = contracts.reduce((most, c) => Math.max(most, num(c.value) || 0), 0) < 100_000 ? 1e6 : 1;
  const dollars = (v: string) => (num(v) || 0) * moneyUnit;
  // With the change of units, the guaranteed figure became the money fully guaranteed at signing
  // (Joe Burrow, 2023: $146.5 million of $275 million), no longer the larger total people quote. The clue says so.
  const sureWord = moneyUnit === 1e6 ? 'guaranteed at signing' : 'guaranteed';
  const millions = (v: number) => `$${(Math.round(v / 1e5) / 10).toString().replace(/\.0$/, '')} million`;
  // The same deal listed under two teams means the player was moved: which team signed it isn't clear, so skip it.
  const dealTeams = new Map<string, Set<string>>();
  const dealKey = (c: Row) => `${c.otc_id || c.player}|${c.year_signed}|${c.value}`;
  for (const c of contracts) dealTeams.set(dealKey(c), (dealTeams.get(dealKey(c)) ?? new Set<string>()).add(c.team));
  const deals = contracts.filter((c) => c.player && c.team && !c.team.includes('/') && dealTeams.get(dealKey(c))!.size === 1 && OTC_POSITIONS[c.position] && num(c.years) >= 2 && dollars(c.value) >= 30e6 && num(c.year_signed) >= 1990);
  const dealTeam = (c: Row) => (c.team === 'Commanders' ? nickname(teamName('WAS', num(c.year_signed))) : c.team);
  const topDeals: Row[] = [];
  for (const y of [...new Set(deals.map((c) => num(c.year_signed)))].sort()) {
    const seen = new Set<string>();
    for (const c of deals.filter((c) => num(c.year_signed) === y).sort((a, b) => dollars(b.value) - dollars(a.value))) {
      if (seen.has(c.player) || seen.size >= 10) continue;
      seen.add(c.player);
      topDeals.push(c);
    }
  }
  for (const c of topDeals) {
    const y = num(c.year_signed), pos = OTC_POSITIONS[c.position];
    const money = millions(dollars(c.value)), sure = dollars(c.guaranteed) >= 10e6 ? millions(dollars(c.guaranteed)) : '';
    const peers = topDeals.filter((x) => x.player !== c.player && OTC_POSITIONS[x.position] === pos && Math.abs(num(x.year_signed) - y) <= 3).map((x) => x.player);
    const sameYear = topDeals.filter((x) => x.player !== c.player && num(x.year_signed) === y).map((x) => x.player);
    // The size of the deal is the fame of the deal: the record-setters are the cheap tiles.
    add(moneyCat, `deal_${c.otc_id || c.player}_${y}`, pick(`deal${c.player}${y}`, [
      `In ${y}, the ${dealTeam(c)} gave this ${pos} a ${num(c.years)}-year, ${money} contract${sure ? `, ${sure} of it ${sureWord}` : ''}.`,
      `Show him the money: this ${dealTeam(c)} ${pos} signed for ${money} over ${num(c.years)} years in ${y}.`,
    ]), c.player, pickDistractors(c.player, [...new Set(peers)].slice(0, 5), [...new Set(sameYear)], `deal${c.player}${y}`), dollars(c.value) >= 100e6 ? 2 : dollars(c.value) >= 60e6 ? 3 : 4, nameAliases(c.player));
  }

  // ---- Deep cuts for columns with too few level-5 clues ------------------------
  // These ask for details most fans forget: the losing starter of an old conference final, a
  // former stadium, the team that drafted a player better known elsewhere. Each is kept only
  // when the usual grader calls it level 5; easy clues keep their own levels.
  {
    type Deep = { key: string; clue: string; answer: string; wrong: string[]; aliases?: string[]; kind?: string; hints?: string[]; fitsToo?: string[] };
    const deepCounts = new Map<string, number>();
    const deepUsed = new Map<string, Set<string>>();
    const LIMIT = 18;
    const full = (cat: Category) => (deepCounts.get(cat.id) ?? 0) >= LIMIT;
    const addDeep = (cat: Category, d: Deep, distinct = d.answer): boolean => {
      if (full(cat) || !d.answer || d.answer === 'NA' || /\bNA\b|undefined|NaN/.test(d.clue)) return false;
      const used = deepUsed.get(cat.id) ?? new Set<string>();
      if (used.has(distinct)) return false;
      const clue = fixArticles(cap(d.clue.replace(/\s{2,}/g, ' ')));
      const g = grader.grade({ categoryId: cat.id, key: d.key, clue, answer: d.answer, base: 5 });
      if (g.level !== 5) return false;
      const before = cat.entries.length;
      add(cat, d.key, clue, d.answer, pickDistractors(d.answer, [], d.wrong, d.key), 5, d.aliases ?? [d.answer], d.kind, d.fitsToo ?? []);
      if (cat.entries.length === before) return false;
      const e = cat.entries[before];
      if (e.distractors.length < 7) {
        cat.entries.pop();
        return false;
      }
      if (d.hints) e.hints = d.hints.map((h) => fixArticles(h));
      if (d.hints) e.clue = e.hints!.join(' ');
      used.add(distinct);
      deepUsed.set(cat.id, used);
      deepCounts.set(cat.id, (deepCounts.get(cat.id) ?? 0) + 1);
      return true;
    };
    const ok = (s: string | undefined): s is string => Boolean(s && s.trim() && s !== 'NA');
    const fame = (d: Row) => grader.fameOf(d.pfr_player_name, { team: nickname(teamName(d.team, num(d.season))), group: posGroup(d.position) as Group }) ?? 3;
    const draftId = (d: Row) => d.pfr_player_id || d.pfr_player_name;
    const personPeers = (d: Row) => draft
      .filter((x) => x !== d && posGroup(x.position) === posGroup(d.position) && Math.abs(num(x.season) - num(d.season)) <= 4 && (num(x.probowls) >= 1 || num(x.w_av) >= 30))
      .map((x) => x.pfr_player_name)
      .slice(0, 120);
    const deepPlayers = shuffle(draft.filter((d) => {
      if (!d.gsis_id || !d.pfr_player_name || !ok(d.college) || ['K', 'P', 'LS'].includes(d.position)) return false;
      if (posGroup(d.position) === 'OL') return false;
      return num(d.probowls) >= 1 && num(d.games) >= 50 && fame(d) >= 1.5;
    }), 'deep-players');

    // Conference championship games: who started at quarterback or coached the losing side.
    for (const g of shuffle(played.filter((x) => x.game_type === 'CON'), 'deep-con')) {
      const s = num(g.season);
      const homeWon = num(g.home_score) > num(g.away_score);
      const [w, l] = homeWon ? ['home', 'away'] as const : ['away', 'home'] as const;
      const conf = conference(g.home_team, s);
      const winner = name(g, w), loser = name(g, l);
      const hi = num(g[`${w}_score`]), lo = num(g[`${l}_score`]);
      const seasonGames = played.filter((x) => num(x.season) === s);
      const qb = g[`${l}_qb_name`], coach = g[`${l}_coach`];
      if (s % 2 === 0 && ok(qb)) {
        const pool = [...new Set(seasonGames.flatMap((x) => [x.home_qb_name, x.away_qb_name]).filter(ok))];
        addDeep(conCat, { key: `deep_conqb_${g.game_id}_${s}`,
          clue: `This quarterback started for a losing team in the ${conf} Championship Game after the ${s} season, when the ${winner} won ${hi}-${lo}.`,
          answer: qb, aliases: nameAliases(qb), wrong: pool.filter((q) => q !== g[`${w}_qb_name`]), kind: 'person' });
      } else if (ok(coach)) {
        const pool = [...new Set(seasonGames.flatMap((x) => [x.home_coach, x.away_coach]).filter(ok))];
        addDeep(conCat, { key: `deep_concoach_${g.game_id}_${s}`,
          clue: `This head coach lost the ${conf} Championship Game after the ${s} season, when the ${winner} ended his team's year ${hi}-${lo}.`,
          answer: coach, aliases: nameAliases(coach), wrong: pool.filter((q) => q !== g[`${w}_coach`]), kind: 'person' });
      }
      if (full(conCat)) break;
    }
    // Fill any gap with exact scores, the hardest detail of a championship game.
    for (const g of shuffle(played.filter((x) => x.game_type === 'CON'), 'deep-con-score')) {
      if ((deepCounts.get(conCat.id) ?? 0) >= 12) break;
      const s = num(g.season);
      const homeWon = num(g.home_score) > num(g.away_score);
      const [w, l] = homeWon ? ['home', 'away'] as const : ['away', 'home'] as const;
      const conf = conference(g.home_team, s);
      const answer = `${num(g[`${w}_score`])}-${num(g[`${l}_score`])}`;
      addDeep(conCat, { key: `deep_conscore_${g.game_id}_${s}`,
        clue: `The ${name(g, w)} beat the ${name(g, l)} by this final score in the ${conf} Championship Game after the ${s} season.`,
        answer, wrong: ['24-17', '27-10', '21-7'], kind: 'score' }, answer + g.game_id);
    }

    if (seasonOn) {
      const cs = currentSeason;
      const sortedNow = played.filter((g) => num(g.season) === cs).sort((a, b) => a.gameday.localeCompare(b.gameday));
      const nowCoaches = new Map<string, string>();
      for (const g of sortedNow) for (const side of ['home', 'away']) {
        const c = g[`${side}_coach`];
        if (ok(c)) nowCoaches.set(g[`${side}_team`], c);
      }
      const coachCat = categories.get('head_coaches');
      const currentList = [...new Set(nowCoaches.values())];
      if (coachCat) {
        // An old game whose winning head coach is still coaching in the league: the clue names only the opponent.
        for (const [code, coach] of shuffle([...nowCoaches], 'deep-coaches')) {
          const earlier = played.filter((g) => num(g.season) >= currentSeason - 15 && num(g.season) <= lastComplete && g.game_type === 'REG' &&
            ((g.home_coach === coach && num(g.home_score) > num(g.away_score)) || (g.away_coach === coach && num(g.away_score) > num(g.home_score))));
          // Prefer a season with another franchise, which fans connect with him less.
          const elsewhere = earlier.filter((g) => franchise(g.home_coach === coach ? g.home_team : g.away_team) !== franchise(code));
          const candidates = shuffle(elsewhere.length ? elsewhere : earlier, 'deep-coach-' + coach);
          for (const g of candidates.slice(0, 8)) {
            const w = g.home_coach === coach ? 'home' : 'away', l = w === 'home' ? 'away' : 'home';
            const s = num(g.season);
            if (addDeep(coachCat, { key: `deep_coach_${cs}_${coach}`,
              clue: `This head coach is still leading an NFL team in ${cs}. In Week ${num(g.week)} of ${s}, he coached the team that beat the ${name(g, l)} ${num(g[`${w}_score`])}-${num(g[`${l}_score`])}.`,
              answer: coach, aliases: nameAliases(coach), wrong: currentList, kind: 'person' })) break;
          }
          if (full(coachCat)) break;
        }
        // First-time coaches have no earlier win: ask about a single game of this season.
        for (const [code, coach] of shuffle([...nowCoaches], 'deep-coaches-now')) {
          if ((deepCounts.get(coachCat.id) ?? 0) >= 12) break;
          const g = sortedNow.find((x) => x.game_type === 'REG' &&
            ((x.home_team === code && x.home_coach === coach) || (x.away_team === code && x.away_coach === coach)));
          if (!g) continue;
          const side = g.home_team === code ? 'home' : 'away', other = side === 'home' ? 'away' : 'home';
          const us = num(g[`${side}_score`]), them = num(g[`${other}_score`]);
          const result = us > them ? `beat the ${name(g, other)} ${us}-${them}` : us < them ? `lost ${them}-${us} to the ${name(g, other)}` : `tied the ${name(g, other)} ${us}-${them}`;
          addDeep(coachCat, { key: `deep_coachnow_${cs}_${coach}`,
            clue: `In Week ${num(g.week)} of ${cs}, this head coach's team ${result}. He leads the same team now, and his opponent's head coach that day was ${g[`${other}_coach`]}.`,
            answer: coach, aliases: nameAliases(coach), wrong: currentList.filter((c) => c !== g[`${other}_coach`]), kind: 'person' });
        }
      }

      // Former home stadiums: where a team played in an earlier season.
      const stadiumCat = categories.get('stadiums');
      if (stadiumCat) {
        const homes = new Map<string, Row[]>();
        for (const g of regGames) {
          const s = num(g.season);
          if (s >= cs - 1 || s < cs - 25 || g.location !== 'Home' || !ok(g.stadium)) continue;
          const k = `${s}|${g.home_team}`;
          homes.set(k, [...(homes.get(k) ?? []), g]);
        }
        for (const [k, list] of shuffle([...homes], 'deep-stadiums')) {
          if (full(stadiumCat)) break;
          const [year, code] = k.split('|'), s = Number(year);
          const names = mostCommon(list.map((g) => stadiumIn(g.stadium, s)));
          if (!names.length || names[0][1] < 6) continue;
          const stadium = names[0][0];
          // A generic name fits several buildings and makes a poor answer.
          if (stadium === 'The Coliseum') continue;
          const row = list.find((g) => stadiumIn(g.stadium, s) === stadium)!;
          // Only where the name or the building has since changed: that's what makes it a deep cut.
          const todayHomes = played.filter((g) => num(g.season) === cs && g.location === 'Home' && franchise(g.home_team) === franchise(code));
          if (!todayHomes.length || todayHomes.some((g) => g.stadium === stadium)) continue;
          if (STADIUM_NAME_NOW[row.stadium_id] && STADIUM_NAME_NOW[row.stadium_id] !== stadium && s >= cs - 1) continue;
          if (code === 'HOU' && s >= 2026) continue;
          const sameBuilding = new Set(games.filter((g) => g.stadium_id && g.stadium_id === row.stadium_id).map((g) => g.stadium));
          const pool = [...new Set(regGames.filter((g) => Math.abs(num(g.season) - s) <= 1 && g.location === 'Home' && ok(g.stadium))
            .filter((g) => !(row.stadium_id && g.stadium_id === row.stadium_id))
            .map((g) => stadiumIn(g.stadium, num(g.season)))
            .filter((n) => n !== stadium && n !== 'The Coliseum' && !sameBuilding.has(n) && !list.some((g) => g.stadium === n)))];
          addDeep(stadiumCat, { key: `deep_stadium_${s}_${code}`,
            clue: `The ${teamName(code, s)} played most of their ${s} home games in this stadium.`,
            answer: stadium, aliases: [stadium], wrong: pool, kind: 'stadium' }, franchise(code));
        }
      }

      // Current stars, the other way round: name a lesser-known one from his draft and school, without his team.
      const starsCat = categories.get('stars_now');
      if (starsCat) {
        const rows = statsBySeason.get(cs) ?? [];
        const top = [...rows].sort((a, b) => (num(b.fantasy_points_ppr) || 0) - (num(a.fantasy_points_ppr) || 0)).slice(0, 160);
        for (const p of shuffle(top.slice(30), 'deep-stars')) {
          if (full(starsCat)) break;
          if (!['QB', 'RB', 'WR', 'TE'].includes(p.position)) continue;
          const r = rosterNow.get(p.player_id);
          const d = draft.find((x) => x.gsis_id && x.gsis_id === p.player_id);
          if (!r || !r.team || !d || !ok(d.college)) continue;
          const point = num(p.fantasy_points_ppr);
          if (!(point > 0)) continue;
          const peers = top.filter((x) => x.player_id !== p.player_id && x.position === p.position).map((x) => x.player_display_name);
          const more = [...rosterNow.values()].filter((x) => x.position === p.position && x.gsis_id !== p.player_id && ok(x.full_name)).map((x) => x.full_name);
          const answer = p.player_display_name;
          // Other current players from the same school and draft would fit too: leave them out, or skip the clue.
          const twins = [...rosterNow.values()].filter((x) => x.gsis_id !== p.player_id && x.position === p.position &&
            draft.some((y) => y.gsis_id === x.gsis_id && y.season === d.season && y.college === d.college));
          if (twins.length) continue;
          addDeep(starsCat, { key: `deep_star_${cs}_${p.player_id}`,
            clue: `This ${posWord(p.position)}, drafted out of ${d.college} in the ${ROUND_WORDS[num(d.round) - 1] ?? ordinal(num(d.round))} round in ${d.season}, has put up ${fantasyLine(p)} through Week ${latestFullWeek} of ${cs}.`,
            answer, aliases: nameAliases(answer), wrong: [...peers, ...more.slice(0, 30)], kind: 'person' });
        }
      }
    }

    // Draft days: players with a Pro Bowl or two, mostly remembered for another team.
    const draftCandidates = [...deepPlayers];
    // The newest decade has fewer finished careers: add its early picks who started real careers.
    draftCandidates.push(...shuffle(draft.filter((d) => num(d.season) >= 2020 && d.gsis_id && num(d.round) <= 2 && num(d.games) >= 30 &&
      posGroup(d.position) !== 'OL' && !['K', 'P', 'LS'].includes(d.position) && fame(d) >= 1.5 && !deepPlayers.includes(d)), 'deep-draft-new'));
    draftCandidates.sort((a, b) => {
      const moved = (d: Row) => {
        const m = mainTeam(d);
        return m && franchiseOfName(m) !== franchiseOfName(teamName(d.team, num(d.season))) ? 0 : 1;
      };
      return moved(a) - moved(b);
    });
    for (const d of draftCandidates) {
      const y = num(d.season), decade = `${Math.floor(y / 10) * 10}s`;
      if (y < 1990) continue;
      const cat = categories.get(`drafted_by_${decade}`);
      if (!cat || full(cat)) continue;
      const team = teamName(d.team, y), player = d.pfr_player_name;
      if (!seasonsWith.get(d.gsis_id)?.has(franchiseOfName(team))) continue;
      const main = mainTeam(d);
      const later = main && franchiseOfName(main) !== franchiseOfName(team) && !namedInClue(player, nickname(team)) ? `, later a ${main} ${posWord(d.position)},` : ',';
      const clue = later === ','
        ? `${cap(posWord(d.position))} ${player} entered the NFL as the ${ordinal(num(d.pick))} pick of the ${y} draft, when this team chose him.`
        : `${cap(d.college)} product ${player}${later} was drafted by this team in ${y}.`;
      addDeep(cat, { key: `deep_draft_${draftId(d)}_${y}`, clue, answer: team, aliases: teamAliases(team), wrong: teamsByYear(y), kind: 'team' });
    }

    // Recent drafts are remembered a little better. The deep cut here runs the other way: name
    // the player from the team and the exact pick, without naming his school.
    const recentDraft = categories.get('drafted_by_2020s');
    if (recentDraft) {
      const candidates = draft.filter((d) => num(d.season) >= 2020 && d.gsis_id && ok(d.pfr_player_name) &&
        ['QB', 'RB', 'WR', 'TE', 'DL', 'LB', 'DB'].includes(posGroup(d.position)) &&
        num(d.round) <= 3 && num(d.games) >= 10 && fame(d) >= 1 &&
        (num(d.probowls) >= 1 || num(d.w_av) >= 6) &&
        seasonsWith.get(d.gsis_id)?.has(franchiseOfName(teamName(d.team, num(d.season)))));
      for (const d of shuffle(candidates, 'deep-recent-picks').sort((a, b) => fame(a) - fame(b))) {
        if ((deepCounts.get(recentDraft.id) ?? 0) >= 12) break;
        const y = num(d.season), team = teamName(d.team, y), player = d.pfr_player_name;
        addDeep(recentDraft, { key: `deep_draftpick_${draftId(d)}_${y}`,
          clue: `The ${team} used pick No. ${num(d.pick)} in the ${y} draft on this ${posWord(d.position)}.`,
          answer: player, aliases: nameAliases(player), wrong: personPeers(d), kind: 'person' });
      }
    }

    // Prefer the better-known players that still make a true deep cut, not the most obscure ones.
    const deepByFame = [...deepPlayers].sort((a, b) => fame(a) - fame(b));
    // Colleges of Pro Bowlers most fans remember less well than the stars above.
    for (const d of deepByFame) {
      const y = num(d.season);
      const cat = categories.get(`colleges_${y >= 2005 ? 'modern' : 'classic'}`);
      if (!cat || full(cat) || !allColleges.includes(d.college)) continue;
      // Spread the clues over the years rather than leaning on the very oldest.
      const elsewhere = otherSchools.get(d.gsis_id) ?? [];
      const excluded = new Set([d.college, ...elsewhere]);
      addDeep(cat, { key: `deep_college_${draftId(d)}_${y}`,
        clue: `The ${nickname(teamName(d.team, y))} drafted ${posWord(d.position)} ${d.pfr_player_name} out of this school in ${y}. He made ${num(d.probowls) === 1 ? 'one Pro Bowl' : num(d.probowls) + ' Pro Bowls'}.`,
        answer: d.college, aliases: [d.college], wrong: allColleges.filter((c) => !excluded.has(c)), kind: 'college' }, d.pfr_player_name);
    }

    // Who Am I?: lesser-known Pro Bowlers, identified by their draft and career.
    for (const d of deepByFame) {
      if (full(whoCat)) break;
      if (whoCat.entries.some((e) => e.answer === d.pfr_player_name)) continue;
      const y = num(d.season), player = d.pfr_player_name;
      const m = seasonsWith.get(d.gsis_id);
      if (!m?.size) continue;
      const stops = [...m.entries()].sort((a, b) => b[1].n - a[1].n);
      const team = wornMost(stops[0][1]);
      const pos = KNOWN_AS[player] ?? posWord(d.position);
      const pb = num(d.probowls);
      const hints = [
        `I came into the NFL out of ${d.college}.`,
        `I was drafted in ${y}, ${num(d.pick) === 1 ? 'first overall' : `with pick No. ${num(d.pick)}`}.`,
        `I made ${plural(pb, 'Pro Bowl')}.`,
        `The team I spent the most seasons with was the ${team}, and I played ${pos}.`,
      ];
      // The Pro Bowl wording must read naturally for one.
      if (pb === 1) hints[2] = 'I made one Pro Bowl.';
      if (addDeep(whoCat, { key: `deep_who_${draftId(d)}_${y}`, clue: hints.join(' '), answer: player, aliases: nameAliases(player),
        wrong: personPeers(d), kind: 'person', hints })) {
        // Stored above with the hints.
      }
    }

    // Division champions: the starting quarterback of an older champion, without naming the team.
    const divSeasons: [number, string][] = [];
    for (let s = 2002; s <= lastComplete; s++) for (const div of Object.keys(DIVISIONS)) divSeasons.push([s, div]);
    for (const [s, div] of shuffle(divSeasons, 'deep-div')) {
      if (full(divCat)) break;
      const table = seasonTeamRows(s).filter((r) => DIVISIONS[div].includes(franchise(r.code))).sort((a, b) => b.pct - a.pct);
      if (table.length < 4 || table[0].pct === table[1].pct) continue;
      const champ = table[0];
      const qb = clearStarter(s, champ.code);
      if (!qb) continue;
      const pool = [...new Set(regGames.filter((g) => num(g.season) === s).flatMap((g) => [g.home_qb_name, g.away_qb_name]).filter(ok))];
      addDeep(divCat, { key: `deep_divqb_${s}_${div.replace(' ', '')}`,
        clue: `This quarterback started most of the games for the team that won the ${s} ${div}.`,
        answer: qb, aliases: nameAliases(qb), wrong: pool, kind: 'person',
        fitsToo: startedFor(s, champ.code).filter((q) => q !== qb) }, `${qb}|${Math.floor(s / 4)}`);
    }

    // Fantasy: the third-place finishers at each position, with no team named.
    const fantasySeasons = shuffle([...statsBySeason.keys()].filter((s) => s <= lastComplete), 'deep-fantasy');
    for (const s of fantasySeasons) {
      if (full(fantasyCat)) break;
      for (const pos of shuffle(['QB', 'RB', 'WR', 'TE'], `deep-fan-${s}`)) {
        const ranked = (statsBySeason.get(s) ?? []).filter((r) => r.position === pos && num(r.fantasy_points_ppr) > 0)
          .sort((a, b) => num(b.fantasy_points_ppr) - num(a.fantasy_points_ppr));
        if (ranked.length < 10) continue;
        const third = ranked[2], p = num(third.fantasy_points_ppr);
        if (num(ranked[1].fantasy_points_ppr) - p < 1 || p - num(ranked[3].fantasy_points_ppr) < 1) continue;
        if (ranked.slice(0, 8).some((r) => isShort(r, s))) continue;
        if (addDeep(fantasyCat, { key: `deep_fantasy_${s}_${pos}`,
          clue: `This ${posWord(pos)} finished third at his position in fantasy points in ${s}, with ${fantasyLine(third)}.`,
          answer: third.player_display_name, aliases: nameAliases(third.player_display_name),
          wrong: ranked.slice(3, 16).map((r) => r.player_display_name).concat(ranked.slice(0, 2).map((r) => r.player_display_name)), kind: 'person' })) break;
      }
    }
  }

  // ---- Hand-written columns (scripts/data/legends.json) ----------------------
  // Their levels are set by hand, so they skip the grading below.
  const handWritten = new Set<string>();
  const legends = JSON.parse(readFileSync(join(ROOT, 'scripts', 'data', 'legends.json'), 'utf8')) as {
    // `kind` says what the answer is when the lookup can't know: "other" for a play or a nickname that reads like a name.
    categories: { id: string; title: string; description: string; clues: { clue: string; answer: string; wrong: string[]; level: number; also?: string[]; kind?: string }[] }[];
  };
  const guessedNames = new Set<string>();
  for (const lc of legends.categories) {
    const cat = category(lc.id, lc.title, lc.description);
    handWritten.add(cat.id);
    for (const c of lc.clues) {
      // The id follows the answer and the start of the clue, so fixing a typo later keeps it.
      if (c.kind && !ANSWER_KINDS.includes(c.kind)) throw new Error(`legends.json: unknown kind "${c.kind}" for "${c.answer}"`);
      add(cat, `hand_${lc.id}_${c.answer}_${c.clue.slice(0, 24)}`, c.clue, c.answer, c.wrong, c.level, [c.answer, ...(c.also ?? [])], c.kind);
    }
    for (const e of cat.entries) {
      delete e.grade;
      if (FINAL_CATEGORY_IDS.has(cat.id) && handWrittenFinal(e.difficulty, e.answer)) e.final = true;
      if (e.kind) continue;
      // Nobody placed it. A legend from before the data ("Vince Lombardi") reads like a name and
      // is left for the game to guess, so his last name still counts; anything else is a phrase.
      if (NAME_SHAPE.test(e.answer)) guessedNames.add(e.answer);
      else e.kind = 'other';
    }
  }
  if (guessedNames.size) console.log(`Hand-written answers with no kind, taken for people's names (give a play or a nickname "kind": "other" in legends.json): ${[...guessedNames].sort().join(', ')}`);

  // A column with too few questions to fill a board is left out below. Say which, since nothing else
  // does (tests/question-bank.ts then fails the weekly refresh if it was one that should be there).
  for (const c of categories.values()) if (c.entries.length < 5) warn(`Column "${c.title}" (${c.id}) has only ${c.entries.length} questions and is left out`);

  // ---- Write ---------------------------------------------------------------
  const out = [...categories.values()].filter((c) => c.entries.length >= 5);
  // Drop accidental duplicates (same id from two templates).
  for (const c of out) c.entries = c.entries.filter((e, i, a) => a.findIndex((x) => x.id === e.id) === i);
  // One scale for the whole bank (see grading.ts): a level means the same in every column, so
  // a column of gimmes has no expensive tiles and a column of deep cuts has no cheap ones.
  const graded: object[] = [];
  for (const c of out) {
    if (handWritten.has(c.id)) continue;
    for (const e of c.entries) {
      const g = e.grade!;
      e.difficulty = g.level;
      if (g.final) e.final = true;
      graded.push({ id: e.id, column: c.title, clue: e.clue, answer: e.answer, ...g });
      delete e.grade;
    }
  }
  // For scripts/level-report.ts: every clue's score and the reasons for it.
  if (process.env.GRADES_OUT) writeFileSync(process.env.GRADES_OUT, JSON.stringify(graded));
  const total = out.reduce((n, c) => n + c.entries.length, 0);
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify({
    generatedAt: new Date().toISOString(),
    // Between the schedule's release and the end of Week 1 the last finished season is still the news.
    dataThrough: seasonOn ? `${currentSeason} season, Week ${latestFullWeek}` : `${lastComplete} season`,
    source: 'nflverse (https://github.com/nflverse), CC BY 4.0',
    questionCount: total,
    // Levels mean the same in every column, and Finals are marked (tests/question-bank.ts checks a bank that says so).
    levels: 'absolute',
    // This builder writes clues for every tile of a column's ladder (tests/question-bank.ts checks a bank that says so).
    ladders: true,
    // Wrong answers went through choices.ts (tests/answer-options.ts holds such a bank to it).
    choices: 'fair',
    // Which columns about the season being played belong in this bank. Said from the calendar and not from
    // what was written, so tests/question-bank.ts can tell a column that failed from one that is out of season.
    live: { thisWeek: seasonOn, season: seasonOn && latestFullWeek >= SEASON_SO_FAR_FROM },
    pickem: pickemData(games, new Date()),
    categories: out,
  }));
  console.log(`Wrote ${total} questions in ${out.length} categories to ${OUT}`);
  for (const c of out) {
    const byDiff = [1, 2, 3, 4, 5].map((d) => c.entries.filter((e) => e.difficulty === d).length).join('/');
    console.log(`  ${c.title.padEnd(36)} ${String(c.entries.length).padStart(4)}  (difficulty 1-5: ${byDiff})`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
