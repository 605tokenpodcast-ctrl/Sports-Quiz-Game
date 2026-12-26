// Which columns about the season being played should be in a bank (not a test itself: the tests share it).
// The builder says so in the bank's header, from the calendar: This Week in the NFL and today's coaches,
// stadiums and stars from the end of Week 1 to the Super Bowl, the season so far from Week 3. A bank from
// before that header counts as in season, so nothing about it goes unchecked.
export type LiveColumns = {thisWeek: boolean; season: boolean};

export const liveColumns = (bank: {live?: LiveColumns}): LiveColumns => bank.live ?? {thisWeek: true, season: true};
