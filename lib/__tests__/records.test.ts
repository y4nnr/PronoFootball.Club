import {
  computeRecords,
  topNWithTies,
  outcomeFromScore,
  dayKey,
  type RecordsInput,
  type RecordsInputBet,
  type RecordsInputGame,
} from '../records';

/** Build a fresh empty input the tests extend. */
function emptyInput(): RecordsInput {
  return { games: [], bets: [], competitionUsers: [], competitions: [], users: [] };
}

/** Compose a minimal input. Every test overrides the pieces it cares about. */
function makeInput(parts: Partial<RecordsInput>): RecordsInput {
  return { ...emptyInput(), ...parts };
}

function g(id: string, competitionId: string, date: string, home: number, away: number): RecordsInputGame {
  return { id, competitionId, date: new Date(date), homeScore: home, awayScore: away };
}
function b(userId: string, gameId: string, points: number, s1 = 0, s2 = 0): RecordsInputBet {
  return { userId, gameId, points, score1: s1, score2: s2 };
}

describe('outcomeFromScore', () => {
  it('maps scores to H/D/A', () => {
    expect(outcomeFromScore(2, 1)).toBe('H');
    expect(outcomeFromScore(1, 1)).toBe('D');
    expect(outcomeFromScore(0, 3)).toBe('A');
  });
});

describe('dayKey', () => {
  it('uses UTC calendar date', () => {
    expect(dayKey(new Date('2026-01-02T23:59:59Z'))).toBe('2026-01-02');
    expect(dayKey(new Date('2026-01-03T00:00:00Z'))).toBe('2026-01-03');
  });
});

describe('topNWithTies', () => {
  it('shares rank on ties and keeps everyone at the Nth rank', () => {
    // 1=10, 2=10, 3=8, 4=8, 5=7, 6=5 — with n=3 the ranks go 1,1,3,3. Entry at rank 3 is tied, both are in.
    const items = [10, 10, 8, 8, 7, 5].map(v => ({ v }));
    const got = topNWithTies(items, (a, b) => b.v - a.v, 3);
    expect(got.map(x => [x.v, x.rank])).toEqual([[10, 1], [10, 1], [8, 3], [8, 3]]);
  });

  it('cuts at n when there is no tie at the boundary', () => {
    const items = [10, 9, 8, 7, 6].map(v => ({ v }));
    const got = topNWithTies(items, (a, b) => b.v - a.v, 3);
    expect(got.map(x => [x.v, x.rank])).toEqual([[10, 1], [9, 2], [8, 3]]);
  });

  it('handles empty input', () => {
    expect(topNWithTies<{ v: number }>([], (a, b) => b.v - a.v, 5)).toEqual([]);
  });
});

describe('computeRecords — bestDays / worstDays', () => {
  const competitions = [{ id: 'c1', name: 'UCL 25/26', status: 'ACTIVE', logo: null, startDate: new Date('2025-09-15') }];
  const users = [
    { id: 'u1', name: 'Alice', profilePictureUrl: null },
    { id: 'u2', name: 'Bob', profilePictureUrl: null },
  ];
  const competitionUsers = [
    { userId: 'u1', competitionId: 'c1' },
    { userId: 'u2', competitionId: 'c1' },
  ];

  it('ranks best day by points, keeps betsPlaced / gamesCount from the day', () => {
    const games = [g('g1', 'c1', '2025-10-01T18:00:00Z', 1, 0), g('g2', 'c1', '2025-10-01T20:00:00Z', 2, 2)];
    const bets = [
      b('u1', 'g1', 3, 1, 0), b('u1', 'g2', 3, 2, 2),
      b('u2', 'g1', 1, 2, 0), b('u2', 'g2', 0, 0, 0),
    ];
    const r = computeRecords(makeInput({ games, bets, competitions, users, competitionUsers }));
    expect(r.bestDays[0]).toMatchObject({ userId: 'u1', points: 6, betsPlaced: 2, gamesCount: 2, rank: 1 });
    expect(r.bestDays[1]).toMatchObject({ userId: 'u2', points: 1, rank: 2 });
  });

  it('excludes worst-day candidates with fewer than 5 placed bets', () => {
    const games = Array.from({ length: 6 }, (_, i) => g(`g${i}`, 'c1', `2025-10-0${i + 1}T18:00:00Z`, 1, 0));
    // Alice bets on 5 games same day (= 5 bets) with 0 pts each; Bob bets on 4 games same day with 0 pts each.
    const sameDay = Array.from({ length: 5 }, (_, i) => g(`sd${i}`, 'c1', `2025-10-10T${10 + i}:00:00Z`, 1, 0));
    const bobDay = Array.from({ length: 4 }, (_, i) => g(`bd${i}`, 'c1', `2025-10-11T${10 + i}:00:00Z`, 1, 0));
    const bets = [
      ...sameDay.map(x => b('u1', x.id, 0, 5, 5)),
      ...bobDay.map(x => b('u2', x.id, 0, 5, 5)),
    ];
    const r = computeRecords(makeInput({ games: [...games, ...sameDay, ...bobDay], bets, competitions, users, competitionUsers }));
    expect(r.worstDays).toHaveLength(1);
    expect(r.worstDays[0]).toMatchObject({ userId: 'u1', points: 0, betsPlaced: 5, pointsPerBet: 0 });
  });

  it('bestDayAverages shares the >=5 bets threshold and ranks by points-per-bet DESC', () => {
    // Alice: 5 bets, 10 pts → 2.0/pari. Bob: 4 bets, 12 pts → excluded (< 5 bets).
    const aliceDay = Array.from({ length: 5 }, (_, i) => g(`ad${i}`, 'c1', `2025-10-10T${10 + i}:00:00Z`, 1, 0));
    const bobDay = Array.from({ length: 4 }, (_, i) => g(`bd${i}`, 'c1', `2025-10-11T${10 + i}:00:00Z`, 1, 0));
    const bets = [
      ...aliceDay.map(x => b('u1', x.id, 2, 1, 0)),
      ...bobDay.map(x => b('u2', x.id, 3, 1, 0)),
    ];
    const r = computeRecords(makeInput({ games: [...aliceDay, ...bobDay], bets, competitions, users, competitionUsers }));
    expect(r.bestDayAverages).toHaveLength(1);
    expect(r.bestDayAverages[0]).toMatchObject({ userId: 'u1', points: 10, betsPlaced: 5, pointsPerBet: 2 });
  });
});

describe('computeRecords — mostExactInOneDay', () => {
  const competitions = [{ id: 'c1', name: 'UCL', status: 'ACTIVE', logo: null, startDate: new Date('2025-09-15') }];
  const users = [
    { id: 'u1', name: 'A', profilePictureUrl: null },
    { id: 'u2', name: 'B', profilePictureUrl: null },
  ];
  const competitionUsers = [
    { userId: 'u1', competitionId: 'c1' },
    { userId: 'u2', competitionId: 'c1' },
  ];

  it('tiebreaks equal exact-score counts by fewer bets placed that day', () => {
    // Both players got exactly 2 exact scores on the same day, but u1 placed 3 bets (2/3)
    // while u2 placed 6 bets (2/6). The compact ratio 2/3 beats 2/6.
    const games = Array.from({ length: 6 }, (_, i) => g(`g${i}`, 'c1', `2025-10-01T${10 + i}:00:00Z`, 1, 0));
    const bets = [
      // u1: 3 bets, 2 exact
      b('u1', 'g0', 3, 1, 0), b('u1', 'g1', 3, 1, 0), b('u1', 'g2', 0, 0, 0),
      // u2: 6 bets, 2 exact
      b('u2', 'g0', 3, 1, 0), b('u2', 'g1', 3, 1, 0),
      b('u2', 'g2', 0, 0, 0), b('u2', 'g3', 0, 0, 0), b('u2', 'g4', 0, 0, 0), b('u2', 'g5', 0, 0, 0),
    ];
    const r = computeRecords(makeInput({ games, bets, competitions, users, competitionUsers }));
    expect(r.mostExactInOneDay[0]).toMatchObject({ userId: 'u1', exactScores: 2, betsPlaced: 3 });
    expect(r.mostExactInOneDay[1]).toMatchObject({ userId: 'u2', exactScores: 2, betsPlaced: 6 });
  });
});

describe('computeRecords — leaderRuns / lastRuns', () => {
  const competitions = [{ id: 'c1', name: 'UCL', status: 'ACTIVE', logo: null, startDate: new Date('2025-09-15') }];
  const users = [
    { id: 'u1', name: 'A', profilePictureUrl: null },
    { id: 'u2', name: 'B', profilePictureUrl: null },
    { id: 'u3', name: 'C', profilePictureUrl: null },
  ];
  const competitionUsers = [
    { userId: 'u1', competitionId: 'c1' },
    { userId: 'u2', competitionId: 'c1' },
    { userId: 'u3', competitionId: 'c1' },
  ];

  it('tracks a solo leader run across multiple matchdays', () => {
    const games = [
      g('d1g1', 'c1', '2025-10-01T18:00:00Z', 1, 0),
      g('d2g1', 'c1', '2025-10-02T18:00:00Z', 1, 0),
      g('d3g1', 'c1', '2025-10-03T18:00:00Z', 1, 0),
    ];
    const bets = [
      b('u1', 'd1g1', 3), b('u2', 'd1g1', 1), b('u3', 'd1g1', 0),
      b('u1', 'd2g1', 3), b('u2', 'd2g1', 0), b('u3', 'd2g1', 1),
      b('u1', 'd3g1', 0), b('u2', 'd3g1', 3), b('u3', 'd3g1', 3), // u1 now 6, u2 4, u3 4 — u1 still alone leader
    ];
    const r = computeRecords(makeInput({ games, bets, competitions, users, competitionUsers }));
    const u1Leader = r.leaderRuns.find(x => x.userId === 'u1');
    expect(u1Leader).toMatchObject({ length: 3, startDate: '2025-10-01', endDate: '2025-10-03' });
  });

  it('shares a tied-for-first streak between multiple players', () => {
    const games = [
      g('d1g1', 'c1', '2025-10-01T18:00:00Z', 1, 0),
      g('d2g1', 'c1', '2025-10-02T18:00:00Z', 1, 0),
    ];
    const bets = [
      b('u1', 'd1g1', 3), b('u2', 'd1g1', 3), b('u3', 'd1g1', 0),
      b('u1', 'd2g1', 1), b('u2', 'd2g1', 1), b('u3', 'd2g1', 0),
    ];
    const r = computeRecords(makeInput({ games, bets, competitions, users, competitionUsers }));
    // Both u1 and u2 are leaders both days → both have length-2 runs.
    const u1 = r.leaderRuns.find(x => x.userId === 'u1');
    const u2 = r.leaderRuns.find(x => x.userId === 'u2');
    expect(u1?.length).toBe(2);
    expect(u2?.length).toBe(2);
    expect(u1?.rank).toBe(u2?.rank); // ties share rank in the top list
  });
});

describe('computeRecords — loneExact', () => {
  const competitions = [{ id: 'c1', name: 'UCL', status: 'ACTIVE', logo: null, startDate: new Date('2025-09-15') }];
  const users = [
    { id: 'u1', name: 'A', profilePictureUrl: null },
    { id: 'u2', name: 'B', profilePictureUrl: null },
  ];
  const competitionUsers = [
    { userId: 'u1', competitionId: 'c1' },
    { userId: 'u2', competitionId: 'c1' },
  ];

  it('credits a user only when they were the sole exact-scorer on a game', () => {
    const games = [
      g('g1', 'c1', '2025-10-01T18:00:00Z', 1, 0),
      g('g2', 'c1', '2025-10-02T18:00:00Z', 2, 2),
    ];
    const bets = [
      // g1: u1 exact (3), u2 correct outcome (1) → u1 is lone exact
      b('u1', 'g1', 3, 1, 0), b('u2', 'g1', 1, 2, 0),
      // g2: u1 exact and u2 exact → not lone
      b('u1', 'g2', 3, 2, 2), b('u2', 'g2', 3, 2, 2),
    ];
    const r = computeRecords(makeInput({ games, bets, competitions, users, competitionUsers }));
    expect(r.loneExact[0]).toMatchObject({ userId: 'u1', count: 1, mostRecentDate: '2025-10-01' });
    expect(r.loneExact.find(x => x.userId === 'u2')).toBeUndefined();
  });
});

describe('computeRecords — upsetHunters', () => {
  const competitions = [{ id: 'c1', name: 'UCL', status: 'ACTIVE', logo: null, startDate: new Date('2025-09-15') }];
  const users = [
    { id: 'u1', name: 'A', profilePictureUrl: null },
    { id: 'u2', name: 'B', profilePictureUrl: null },
    { id: 'u3', name: 'C', profilePictureUrl: null },
  ];
  const competitionUsers = [
    { userId: 'u1', competitionId: 'c1' },
    { userId: 'u2', competitionId: 'c1' },
    { userId: 'u3', competitionId: 'c1' },
  ];

  it('counts correct bets that went against the predicted majority', () => {
    // Actual: home win. Majority predicted draw. u1 picked home (correct AND against majority) → upset.
    const games = [g('g1', 'c1', '2025-10-01T18:00:00Z', 1, 0)];
    const bets = [
      b('u1', 'g1', 1, 2, 0),  // predicted home (correct outcome) — against the draw-majority
      b('u2', 'g1', 0, 1, 1),  // predicted draw — matches the majority (not an upset even though correct… but 0 pts so skipped anyway)
      b('u3', 'g1', 0, 1, 1),  // predicted draw — majority holder
    ];
    const r = computeRecords(makeInput({ games, bets, competitions, users, competitionUsers }));
    expect(r.upsetHunters[0]).toMatchObject({ userId: 'u1', count: 1 });
  });

  it('skips games with a 3-way tie on predicted outcome', () => {
    const games = [g('g1', 'c1', '2025-10-01T18:00:00Z', 1, 0)];
    const bets = [
      b('u1', 'g1', 1, 2, 0), // home
      b('u2', 'g1', 0, 1, 1), // draw
      b('u3', 'g1', 0, 0, 2), // away
    ];
    const r = computeRecords(makeInput({ games, bets, competitions, users, competitionUsers }));
    expect(r.upsetHunters).toEqual([]);
  });
});

describe('computeRecords — forgottenBets', () => {
  const competitions = [{ id: 'c1', name: 'UCL', status: 'ACTIVE', logo: null, startDate: new Date('2025-09-15') }];
  const users = [
    { id: 'u1', name: 'A', profilePictureUrl: null },
    { id: 'u2', name: 'B', profilePictureUrl: null },
  ];
  const competitionUsers = [
    { userId: 'u1', competitionId: 'c1' },
    { userId: 'u2', competitionId: 'c1' },
  ];

  it('counts games the competition user did not bet on', () => {
    const games = [
      g('g1', 'c1', '2025-10-01T18:00:00Z', 1, 0),
      g('g2', 'c1', '2025-10-02T18:00:00Z', 1, 0),
      g('g3', 'c1', '2025-10-03T18:00:00Z', 1, 0),
    ];
    const bets = [b('u1', 'g1', 3), b('u2', 'g1', 0), b('u2', 'g2', 0), b('u2', 'g3', 0)];
    const r = computeRecords(makeInput({ games, bets, competitions, users, competitionUsers }));
    const u1 = r.forgottenBets.find(x => x.userId === 'u1');
    expect(u1).toMatchObject({ forgotten: 2, gamesCount: 3 });
    expect(r.forgottenBets.find(x => x.userId === 'u2')).toBeUndefined(); // bet on all 3, no forgotten
  });
});

describe('computeRecords — bestCompetitionAverages', () => {
  const competitions = [{ id: 'c1', name: 'UCL', status: 'ACTIVE', logo: null, startDate: new Date('2025-09-15') }];
  const users = [
    { id: 'u1', name: 'A', profilePictureUrl: null },
    { id: 'u2', name: 'B', profilePictureUrl: null },
  ];
  const competitionUsers = [
    { userId: 'u1', competitionId: 'c1' },
    { userId: 'u2', competitionId: 'c1' },
  ];

  it('is points per in-scope game of the competition, missed games counting as 0', () => {
    // 10 games. u1 bets on 4 games with 3 pts each (12 pts, 6 missed = 0).
    // u2 bets on 6 games with 2 pts each (12 pts, 4 missed = 0). Both average 12/10 = 1.2.
    const games = Array.from({ length: 10 }, (_, i) => g(`g${i}`, 'c1', `2025-10-${String(i + 1).padStart(2, '0')}T18:00:00Z`, 1, 0));
    const bets = [
      ...Array.from({ length: 4 }, (_, i) => b('u1', `g${i}`, 3)),
      ...Array.from({ length: 6 }, (_, i) => b('u2', `g${i}`, 2)),
    ];
    const r = computeRecords(makeInput({ games, bets, competitions, users, competitionUsers }));
    expect(r.bestCompetitionAverages).toHaveLength(2);
    expect(r.bestCompetitionAverages[0]).toMatchObject({ points: 12, gamesCount: 10, average: 1.2, rank: 1 });
    expect(r.bestCompetitionAverages[1]).toMatchObject({ points: 12, gamesCount: 10, average: 1.2, rank: 1 });
  });

  it('has no bets-placed threshold — a single bet still qualifies', () => {
    // 10 games, u1 bets on only 1 with 3 pts → 3/10 = 0.3.
    const games = Array.from({ length: 10 }, (_, i) => g(`g${i}`, 'c1', `2025-10-${String(i + 1).padStart(2, '0')}T18:00:00Z`, 1, 0));
    const bets = [b('u1', 'g0', 3)];
    const r = computeRecords(makeInput({ games, bets, competitions, users, competitionUsers }));
    const u1 = r.bestCompetitionAverages.find(x => x.userId === 'u1');
    expect(u1).toMatchObject({ points: 3, gamesCount: 10, average: 0.3 });
  });

  it('sums Bet.points for the total — any bonus already stored on bets flows through', () => {
    // Simulates the final-winner bonus: it is written straight into Bet.points by
    // lib/award-final-winner-points.ts, so a plain sum of bet.points already
    // matches "Historique des Compétitions". Here one of u1's bets carries the
    // 5-point bonus added on top of a correct outcome.
    const games = [
      g('g1', 'c1', '2025-10-01T18:00:00Z', 1, 0),
      g('g2', 'c1', '2025-10-02T18:00:00Z', 1, 0),
    ];
    const bets = [
      b('u1', 'g1', 3, 1, 0),      // exact
      b('u1', 'g2', 1 + 5, 2, 0),  // correct outcome + final-winner bonus
    ];
    const r = computeRecords(makeInput({ games, bets, competitions, users, competitionUsers }));
    const u1 = r.bestCompetitionAverages.find(x => x.userId === 'u1');
    expect(u1).toMatchObject({ points: 9, gamesCount: 2, average: 4.5 });
  });

  it('uses the extended scope when provided — reaches competitions outside the primary cutoff', () => {
    // Primary is empty (CL 25/26+). Extended holds Euro 2016 with one user.
    // bestCompetitionAverages must still see them.
    const euroComp = { id: 'euro16', name: 'UEFA Euro 2016', status: 'COMPLETED', logo: null, startDate: new Date('2016-06-10') };
    const extendedGames = [
      g('e1', 'euro16', '2016-06-10T18:00:00Z', 2, 1),
      g('e2', 'euro16', '2016-06-11T18:00:00Z', 1, 1),
    ];
    const extendedBets = [
      b('u1', 'e1', 3), b('u1', 'e2', 1),
    ];
    const r = computeRecords(makeInput({
      games: [], bets: [], competitionUsers: [], competitions: [], users,
      extendedScope: {
        games: extendedGames,
        bets: extendedBets,
        competitionUsers: [{ userId: 'u1', competitionId: 'euro16' }],
        competitions: [euroComp],
        users,
      },
    }));
    expect(r.bestCompetitionAverages[0]).toMatchObject({
      userId: 'u1',
      competition: { id: 'euro16', name: 'UEFA Euro 2016' },
      points: 4,
      gamesCount: 2,
      average: 2,
    });
  });
});
