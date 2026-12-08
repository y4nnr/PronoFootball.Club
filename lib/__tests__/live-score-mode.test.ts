import {
  scoreTeamMatch,
  isYouthReserveOrWomenFixture,
  pickBestFixture,
  type ApiFixtureLike,
} from '../live-score-mode';

// Build a minimal API fixture object. `date` is an ISO string, matching the API shape.
function fx(args: {
  id: number;
  home: string;
  away: string;
  date: string;
  league?: string;
  leagueId?: number;
}): ApiFixtureLike {
  return {
    fixture: { id: args.id, date: args.date },
    league: { id: args.leagueId, name: args.league },
    teams: { home: { name: args.home }, away: { name: args.away } },
  };
}

describe('scoreTeamMatch', () => {
  it('scores exact normalized matches at 3', () => {
    expect(scoreTeamMatch('Villarreal', 'Villarreal')).toBe(3);
    expect(scoreTeamMatch('Bodø/Glimt', 'Bodo Glimt')).toBe(3);
  });

  it('scores substring matches at 2', () => {
    expect(scoreTeamMatch('Real Madrid', 'Real Madrid CF')).toBe(2);
  });

  it('scores shared-token matches at 1 for one-letter spelling differences', () => {
    expect(scoreTeamMatch('Bayern Munich', 'Bayern München')).toBe(1);
    expect(scoreTeamMatch('Slavia Prague', 'Slavia Praha')).toBe(1);
    expect(scoreTeamMatch('Sabah FK', 'Sabah FA')).toBe(1);
  });

  it('returns 0 for unrelated names and empties', () => {
    expect(scoreTeamMatch('Villarreal', 'Chelsea')).toBe(0);
    expect(scoreTeamMatch('', 'Villarreal')).toBe(0);
    expect(scoreTeamMatch('Villarreal', '')).toBe(0);
  });
});

describe('isYouthReserveOrWomenFixture', () => {
  it('flags U17/U18/U19/U20/U21/U23 on either side', () => {
    expect(isYouthReserveOrWomenFixture(fx({
      id: 1, home: 'Bayern München U19', away: 'Slavia Praha U19',
      date: '2026-12-08T15:00:00+00:00', league: 'UEFA Youth League',
    }))).toBe(true);
    expect(isYouthReserveOrWomenFixture(fx({
      id: 2, home: 'Chelsea', away: 'Atlético U-21',
      date: '2026-12-08T20:00:00+00:00', league: 'UEFA Champions League',
    }))).toBe(true);
  });

  it('flags reserve suffixes " II" and " B"', () => {
    expect(isYouthReserveOrWomenFixture(fx({
      id: 3, home: 'Real Madrid B', away: 'Alcorcón',
      date: '2026-12-08T20:00:00+00:00', league: 'Primera RFEF',
    }))).toBe(true);
    expect(isYouthReserveOrWomenFixture(fx({
      id: 4, home: 'Barcelona', away: 'Villarreal II',
      date: '2026-12-08T20:00:00+00:00', league: 'La Liga',
    }))).toBe(true);
  });

  it('flags women fixtures by team name or league name', () => {
    expect(isYouthReserveOrWomenFixture(fx({
      id: 5, home: 'Barcelona Women', away: 'Real Madrid',
      date: '2026-12-08T20:00:00+00:00', league: 'Liga F',
    }))).toBe(true);
    expect(isYouthReserveOrWomenFixture(fx({
      id: 6, home: 'Chelsea', away: 'Arsenal',
      date: '2026-12-08T20:00:00+00:00', league: 'Women Super League',
    }))).toBe(true);
    expect(isYouthReserveOrWomenFixture(fx({
      id: 7, home: 'Lyon (W)', away: 'PSG',
      date: '2026-12-08T20:00:00+00:00', league: "D1 Arkema",
    }))).toBe(true);
  });

  it('does not flag senior first-team fixtures', () => {
    expect(isYouthReserveOrWomenFixture(fx({
      id: 1635633, home: 'Bayern München', away: 'Slavia Praha',
      date: '2026-12-08T20:00:00+00:00', league: 'UEFA Champions League',
    }))).toBe(false);
    expect(isYouthReserveOrWomenFixture(fx({
      id: 999, home: 'RB Leipzig', away: 'AC Milan',
      date: '2026-12-08T20:00:00+00:00', league: 'UEFA Champions League',
    }))).toBe(false);
    expect(isYouthReserveOrWomenFixture(fx({
      id: 998, home: 'Villarreal', away: 'Sabah FA',
      date: '2026-12-08T20:00:00+00:00', league: 'UEFA Conference League',
    }))).toBe(false);
  });
});

describe('pickBestFixture — real 2026-12-08 cases', () => {
  // The bug: our senior UCL game was matched to the U19 fixture because both
  // name-scored the same (shared token) and the U19 one happened to be earlier
  // in the API response. The fix must pick 1635633, never 1637401.
  it('picks the senior UCL fixture over the Youth League one for Bayern vs Slavia', () => {
    const game = {
      date: new Date('2026-12-08T20:00:00Z'),
      homeTeam: 'Bayern Munich',
      awayTeam: 'Slavia Prague',
    };
    const fixtures = [
      // Youth comes first in the API response (the original tie-break bug).
      fx({
        id: 1637401, home: 'Bayern München U19', away: 'Slavia Praha U19',
        date: '2026-12-08T15:00:00+00:00', league: 'UEFA Youth League',
      }),
      fx({
        id: 1635633, home: 'Bayern München', away: 'Slavia Praha',
        date: '2026-12-08T20:00:00+00:00', league: 'UEFA Champions League',
      }),
    ];
    const pick = pickBestFixture(game, fixtures);
    expect(pick).not.toBeNull();
    expect(pick!.fixtureId).toBe('1635633');
    expect(pick!.deltaMinutes).toBe(0);
  });

  it('refuses to match if only the Youth fixture is available', () => {
    const game = {
      date: new Date('2026-12-08T20:00:00Z'),
      homeTeam: 'Bayern Munich',
      awayTeam: 'Slavia Prague',
    };
    const fixtures = [
      fx({
        id: 1637401, home: 'Bayern München U19', away: 'Slavia Praha U19',
        date: '2026-12-08T15:00:00+00:00', league: 'UEFA Youth League',
      }),
    ];
    expect(pickBestFixture(game, fixtures)).toBeNull();
  });

  it('handles the one-letter difference case: Villarreal vs Sabah FA', () => {
    const game = {
      date: new Date('2026-12-08T20:00:00Z'),
      homeTeam: 'Villarreal',
      awayTeam: 'Sabah FK',
    };
    const fixtures = [
      fx({
        id: 2222222, home: 'Villarreal', away: 'Sabah FA',
        date: '2026-12-08T20:00:00+00:00', league: 'UEFA Conference League',
      }),
      fx({
        id: 3333333, home: 'Real Madrid', away: 'Barcelona',
        date: '2026-12-08T19:00:00+00:00', league: 'La Liga',
      }),
    ];
    const pick = pickBestFixture(game, fixtures);
    expect(pick).not.toBeNull();
    expect(pick!.fixtureId).toBe('2222222');
  });

  it('handles ordinary senior fixtures: Viking vs Feyenoord', () => {
    const game = {
      date: new Date('2026-12-08T18:45:00Z'),
      homeTeam: 'Viking',
      awayTeam: 'Feyenoord',
    };
    const fixtures = [
      fx({
        id: 4444444, home: 'Viking FK', away: 'Feyenoord',
        date: '2026-12-08T18:45:00+00:00', league: 'UEFA Conference League',
      }),
      fx({
        id: 5555555, home: 'Viking FK II', away: 'Some B-Team',
        date: '2026-12-08T13:00:00+00:00', league: 'Norwegian Reserve League',
      }),
    ];
    const pick = pickBestFixture(game, fixtures);
    expect(pick).not.toBeNull();
    expect(pick!.fixtureId).toBe('4444444');
  });
});

describe('pickBestFixture — guards in isolation', () => {
  const game = {
    date: new Date('2026-12-08T20:00:00Z'),
    homeTeam: 'Bayern Munich',
    awayTeam: 'Slavia Prague',
  };

  it('rejects a fixture whose kickoff differs by more than 2 hours', () => {
    const fixtures = [
      fx({
        id: 10, home: 'Bayern München', away: 'Slavia Praha',
        date: '2026-12-08T15:00:00+00:00', // 5h earlier
        league: 'UEFA Champions League',
      }),
    ];
    expect(pickBestFixture(game, fixtures)).toBeNull();
  });

  it('prefers the kickoff-time-closer fixture when name scores tie', () => {
    const fixtures = [
      fx({
        id: 11, home: 'Bayern München', away: 'Slavia Praha',
        date: '2026-12-08T21:30:00+00:00', // 90 min off
        league: 'Friendly',
      }),
      fx({
        id: 12, home: 'Bayern München', away: 'Slavia Praha',
        date: '2026-12-08T20:00:00+00:00', // on time
        league: 'UEFA Champions League',
      }),
    ];
    const pick = pickBestFixture(game, fixtures);
    expect(pick!.fixtureId).toBe('12');
  });

  it('returns null when two fixtures tie on BOTH score and kickoff delta', () => {
    const fixtures = [
      fx({
        id: 20, home: 'Bayern München', away: 'Slavia Praha',
        date: '2026-12-08T20:00:00+00:00',
        league: 'UEFA Champions League',
      }),
      fx({
        id: 21, home: 'Bayern München', away: 'Slavia Praha',
        date: '2026-12-08T20:00:00+00:00',
        league: 'UEFA Champions League (duplicate feed)',
      }),
    ];
    expect(pickBestFixture(game, fixtures)).toBeNull();
  });

  it('refuses one-sided name matches (home ok, away not scored)', () => {
    const fixtures = [
      fx({
        id: 30, home: 'Bayern München', away: 'Totally Different Club',
        date: '2026-12-08T20:00:00+00:00',
        league: 'UEFA Champions League',
      }),
    ];
    expect(pickBestFixture(game, fixtures)).toBeNull();
  });

  it('returns null and does not crash on an empty fixtures array', () => {
    expect(pickBestFixture(game, [])).toBeNull();
  });
});
