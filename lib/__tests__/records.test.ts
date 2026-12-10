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

describe('computeRecords — biggestClimbs / biggestFalls', () => {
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

  it('skips the first matchday and reports position deltas with tied ranks', () => {
    const games = [
      g('d1g1', 'c1', '2025-10-01T18:00:00Z', 1, 0),
      g('d2g1', 'c1', '2025-10-02T18:00:00Z', 1, 0),
    ];
    // D1: u1=3, u2=1, u3=0 → positions 1,2,3
    // D2: u1=0, u2=3, u3=3 → cum 3,4,3 → positions 2 (u1,u3 tied), 1 (u2), 2 → u2 climbs 2→1 delta=1; u3 climbs 3→2 delta=1; u1 falls 1→2 delta=-1
    const bets = [
      b('u1', 'd1g1', 3), b('u2', 'd1g1', 1), b('u3', 'd1g1', 0),
      b('u1', 'd2g1', 0), b('u2', 'd2g1', 3), b('u3', 'd2g1', 3),
    ];
    const r = computeRecords(makeInput({ games, bets, competitions, users, competitionUsers }));
    const climbUserIds = r.biggestClimbs.map(x => x.userId).sort();
    expect(climbUserIds).toEqual(['u2', 'u3']);
    expect(r.biggestClimbs[0].delta).toBe(1);
    expect(r.biggestFalls[0]).toMatchObject({ userId: 'u1', delta: -1 });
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

describe('computeRecords — comebacks', () => {
  const competitions = [{ id: 'c1', name: 'UCL (done)', status: 'COMPLETED', logo: null, startDate: new Date('2025-09-15') }];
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

  it('surfaces winners who were last at some matchday', () => {
    const games = [
      g('d1g1', 'c1', '2025-10-01T18:00:00Z', 1, 0),
      g('d2g1', 'c1', '2025-10-02T18:00:00Z', 1, 0),
      g('d3g1', 'c1', '2025-10-03T18:00:00Z', 1, 0),
    ];
    // D1: u1=0, u2=3, u3=1  → u1 last
    // D2: u1=+3, u2=0, u3=+0 → cum 3, 3, 1 → u3 last
    // D3: u1=+3, u2=0, u3=+0 → cum 6, 3, 1 → u1 clear winner. u1 was last on D1.
    const bets = [
      b('u1', 'd1g1', 0), b('u2', 'd1g1', 3), b('u3', 'd1g1', 1),
      b('u1', 'd2g1', 3), b('u2', 'd2g1', 0), b('u3', 'd2g1', 0),
      b('u1', 'd3g1', 3), b('u2', 'd3g1', 0), b('u3', 'd3g1', 0),
    ];
    const r = computeRecords(makeInput({ games, bets, competitions, users, competitionUsers }));
    expect(r.comebacks).toHaveLength(1);
    expect(r.comebacks[0]).toMatchObject({ userId: 'u1', worstPosition: 3, worstPositionDate: '2025-10-01' });
  });

  it('excludes winners who were never last', () => {
    const games = [
      g('d1g1', 'c1', '2025-10-01T18:00:00Z', 1, 0),
      g('d2g1', 'c1', '2025-10-02T18:00:00Z', 1, 0),
    ];
    const bets = [
      b('u1', 'd1g1', 3), b('u2', 'd1g1', 1), b('u3', 'd1g1', 0),
      b('u1', 'd2g1', 3), b('u2', 'd2g1', 1), b('u3', 'd2g1', 0),
    ];
    const r = computeRecords(makeInput({ games, bets, competitions, users, competitionUsers }));
    expect(r.comebacks).toEqual([]);
  });

  it('skips competitions that are not COMPLETED', () => {
    const competitionsActive = [{ id: 'c1', name: 'UCL', status: 'ACTIVE', logo: null, startDate: new Date('2025-09-15') }];
    const games = [g('d1g1', 'c1', '2025-10-01T18:00:00Z', 1, 0)];
    const bets = [b('u1', 'd1g1', 0), b('u2', 'd1g1', 3), b('u3', 'd1g1', 1)];
    const r = computeRecords(makeInput({ games, bets, competitions: competitionsActive, users, competitionUsers }));
    expect(r.comebacks).toEqual([]);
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

  it('requires at least 50% of the competition games to be bet', () => {
    const games = Array.from({ length: 10 }, (_, i) => g(`g${i}`, 'c1', `2025-10-${String(i + 1).padStart(2, '0')}T18:00:00Z`, 1, 0));
    // u1 bets on 4 games (40 %) with high points — excluded. u2 bets on 6 games (60 %) — included.
    const bets = [
      ...Array.from({ length: 4 }, (_, i) => b('u1', `g${i}`, 3)),
      ...Array.from({ length: 6 }, (_, i) => b('u2', `g${i}`, 2)),
    ];
    const r = computeRecords(makeInput({ games, bets, competitions, users, competitionUsers }));
    expect(r.bestCompetitionAverages).toHaveLength(1);
    expect(r.bestCompetitionAverages[0]).toMatchObject({ userId: 'u2', betsPlaced: 6, average: 2 });
  });
});
