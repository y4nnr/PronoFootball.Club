import {
  computeBilan,
  type BilanInput,
  type BilanInputGame,
  type BilanInputBet,
  type BilanInputCompetition,
  type BilanInputCompetitionUser,
  type BilanInputUser,
} from '../bilan';

/** Build a fresh empty input tests extend. */
function emptyInput(year = 2026): BilanInput {
  return { year, users: [], competitions: [], games: [], bets: [], competitionUsers: [] };
}
function makeInput(parts: Partial<BilanInput>, year = 2026): BilanInput {
  return { ...emptyInput(year), ...parts };
}

/** Factories: terse, so tests read as data, not setup noise. */
function u(id: string, name: string): BilanInputUser {
  return { id, name, profilePictureUrl: null };
}
function c(
  id: string,
  name: string,
  startISO: string,
  endISO: string,
  status: string,
  sport: 'FOOTBALL' | 'RUGBY' = 'FOOTBALL',
): BilanInputCompetition {
  return {
    id, name, status, sportType: sport, logo: null,
    startDate: new Date(startISO), endDate: new Date(endISO),
  };
}
function g(
  id: string, competitionId: string, dateISO: string,
  homeScore: number, awayScore: number,
  home = 'Home', away = 'Away',
  sport: 'FOOTBALL' | 'RUGBY' = 'FOOTBALL',
): BilanInputGame {
  return {
    id, competitionId, date: new Date(dateISO),
    homeScore, awayScore,
    homeTeamName: home, homeTeamLogo: null,
    awayTeamName: away, awayTeamLogo: null,
    sportType: sport,
  };
}
function b(
  userId: string, gameId: string, points: number, s1: number, s2: number,
  createdAt = '2026-01-01T00:00:00Z',
): BilanInputBet {
  return { userId, gameId, points, score1: s1, score2: s2, createdAt: new Date(createdAt) };
}
function cu(competitionId: string, userId: string): BilanInputCompetitionUser {
  return { competitionId, userId };
}

describe('computeBilan — year numbers', () => {
  it('counts every year game (football + rugby) for matches/bets/points; toopils are football-only', () => {
    const inp = makeInput({
      users: [u('u1', 'A'), u('u2', 'B')],
      competitions: [
        c('cf', 'CL', '2025-09-01', '2026-05-31', 'COMPLETED'),
        c('cr', 'Six Nations', '2026-02-01', '2026-03-10', 'COMPLETED', 'RUGBY'),
      ],
      games: [
        g('g1', 'cf', '2026-01-10', 2, 1),
        g('g2', 'cf', '2026-02-10', 1, 1),
        g('gr', 'cr', '2026-02-20', 10, 7, 'FRA', 'ENG', 'RUGBY'),
      ],
      bets: [
        b('u1', 'g1', 3, 2, 1),   // exact → toopil (counts)
        b('u2', 'g1', 1, 3, 0),
        b('u1', 'g2', 0, 2, 0),
        b('u1', 'gr', 3, 10, 7),  // rugby exact → NOT a toopil (football-only)
      ],
    });
    const out = computeBilan(inp);
    expect(out.numbers).toEqual({ matches: 3, footballMatches: 2, bets: 4, points: 7, toopils: 1 });
  });

  it('only counts games in the year for numbers; podiums still use the whole competition', () => {
    const inp = makeInput({
      users: [u('u1', 'A')],
      competitions: [c('cf', 'CL', '2025-09-01', '2026-05-31', 'COMPLETED')],
      games: [
        g('g0', 'cf', '2025-10-01', 1, 0), // out of 2026
        g('g1', 'cf', '2026-01-10', 2, 1),
      ],
      bets: [
        b('u1', 'g0', 3, 1, 0),  // not in "numbers"
        b('u1', 'g1', 1, 1, 1),  // in "numbers"
      ],
      competitionUsers: [cu('cf', 'u1')],
    });
    const out = computeBilan(inp);
    expect(out.numbers).toEqual({ matches: 1, footballMatches: 1, bets: 1, points: 1, toopils: 0 });
    // Podium pulls both games → 4 points for u1.
    const podium = out.podiums.find(p => p.competition.id === 'cf')!;
    expect(podium.entries[0]).toMatchObject({ userName: 'A', points: 4, exactScores: 1, position: 1 });
  });
});

describe('computeBilan — competitions list', () => {
  it('lists competitions that have at least one game in the year, chronological', () => {
    const inp = makeInput({
      users: [],
      competitions: [
        c('c1', 'World Cup', '2026-06-01', '2026-07-19', 'COMPLETED'),
        c('c2', 'CL 25/26', '2025-09-01', '2026-05-31', 'COMPLETED'),
        c('c0', 'CL 24/25', '2024-09-01', '2025-05-31', 'COMPLETED'), // no year game → hidden
      ],
      games: [
        g('g1', 'c2', '2026-01-10', 1, 0),
        g('g2', 'c1', '2026-06-20', 2, 2),
      ],
    });
    const out = computeBilan(inp);
    expect(out.competitions.map(x => x.id)).toEqual(['c2', 'c1']); // chronological, c0 filtered
  });
});

describe('computeBilan — standings tie-break', () => {
  it('uses totalScoreDifference as a 4th-level tie-break on completed comps', () => {
    // Both users: same totalPoints, same exactScores, same shooters.
    // Only totalScoreDifference breaks the tie — lower is better.
    const inp = makeInput({
      users: [u('u1', 'Yann'), u('u2', 'Benouz')],
      competitions: [c('cf', 'Six Nations 2026', '2026-02-01', '2026-03-10', 'COMPLETED', 'RUGBY')],
      games: [g('g1', 'cf', '2026-02-10', 20, 10, 'FRA', 'ENG', 'RUGBY')],
      bets: [
        b('u1', 'g1', 1, 21, 10),  // predicted 21-10, actual 20-10 → diff = 1 + 0
        b('u2', 'g1', 1, 30, 10),  // predicted 30-10 → diff = 10 + 0
      ],
      competitionUsers: [cu('cf', 'u1'), cu('cf', 'u2')],
    });
    const out = computeBilan(inp);
    expect(out.podiums[0].entries.map(e => [e.userName, e.position])).toEqual([
      ['Yann', 1], ['Benouz', 2],
    ]);
  });

  it('does NOT apply the scoreDiff tie-break on in-progress podiums', () => {
    const inp = makeInput({
      users: [u('u1', 'A'), u('u2', 'B')],
      competitions: [c('c1', 'CL 26/27', '2026-09-01', '2027-06-01', 'ACTIVE')],
      games: [g('g1', 'c1', '2026-10-01', 2, 1)],
      bets: [
        b('u1', 'g1', 1, 2, 2),   // diff 0+1
        b('u2', 'g1', 1, 3, 0),   // diff 1+1
      ],
      competitionUsers: [cu('c1', 'u1'), cu('c1', 'u2')],
    });
    const out = computeBilan(inp);
    expect(out.inProgressPodium?.entries.map(e => e.position)).toEqual([1, 1]);
  });
});

describe('computeBilan — podiums', () => {
  it('builds completed podiums with ties sharing a position', () => {
    const inp = makeInput({
      users: [u('u1', 'A'), u('u2', 'B'), u('u3', 'C')],
      competitions: [c('cf', 'Six Nations', '2026-02-01', '2026-03-10', 'COMPLETED', 'RUGBY')],
      games: [
        g('g1', 'cf', '2026-02-10', 10, 7, 'FRA', 'ENG', 'RUGBY'),
        g('g2', 'cf', '2026-02-17', 20, 15, 'ENG', 'FRA', 'RUGBY'),
      ],
      bets: [
        b('u1', 'g1', 3, 10, 7), // A: 3 + 0 = 3
        b('u2', 'g1', 1, 11, 7), // B: 1 + 2 = 3
        b('u3', 'g1', 0, 7, 10), // C: 0 + 1 = 1
        b('u1', 'g2', 0, 15, 20),
        b('u2', 'g2', 2, 22, 14),
        b('u3', 'g2', 1, 25, 10),
      ],
      competitionUsers: [cu('cf', 'u1'), cu('cf', 'u2'), cu('cf', 'u3')],
    });
    const out = computeBilan(inp);
    const pod = out.podiums[0];
    expect(pod.competition.sportType).toBe('RUGBY');
    // A and B both 3 pts; A has 1 toopil, B has 0 → A rank 1, B rank 2.
    expect(pod.entries.map(e => [e.userName, e.position])).toEqual([
      ['A', 1], ['B', 2], ['C', 3],
    ]);
  });

  it('builds an in-progress podium for the latest active football competition', () => {
    const inp = makeInput({
      users: [u('u1', 'A'), u('u2', 'B')],
      competitions: [
        c('c1', 'CL 26/27', '2026-09-01', '2027-06-01', 'ACTIVE'),
        c('c0', 'CL 25/26', '2025-09-01', '2026-05-31', 'COMPLETED'),
      ],
      games: [
        g('g0', 'c0', '2026-05-01', 1, 0),
        g('g1', 'c1', '2026-10-01', 1, 1),
      ],
      bets: [
        b('u1', 'g1', 3, 1, 1),
        b('u2', 'g1', 1, 2, 1),
      ],
      competitionUsers: [cu('c1', 'u1'), cu('c1', 'u2')],
    });
    const out = computeBilan(inp);
    expect(out.inProgressPodium?.competition.id).toBe('c1');
    expect(out.inProgressPodium?.entries.map(e => [e.userName, e.points])).toEqual([
      ['A', 3], ['B', 1],
    ]);
  });
});

describe('computeBilan — day records', () => {
  it('picks the biggest single-day point total', () => {
    const inp = makeInput({
      users: [u('u1', 'A'), u('u2', 'B')],
      competitions: [c('cf', 'CL', '2026-01-01', '2026-06-01', 'COMPLETED')],
      games: [
        g('g1', 'cf', '2026-01-28', 1, 0),
        g('g2', 'cf', '2026-01-28', 2, 1),
        g('g3', 'cf', '2026-02-05', 3, 0),
      ],
      bets: [
        b('u1', 'g1', 3, 1, 0),  // A: 3+1=4 on Jan 28
        b('u1', 'g2', 1, 1, 0),
        b('u2', 'g1', 0, 0, 1),
        b('u2', 'g2', 3, 2, 1),  // B: 3 on Jan 28
        b('u1', 'g3', 1, 2, 0),
      ],
    });
    const out = computeBilan(inp);
    expect(out.mostPointsInADay[0]).toMatchObject({ userName: 'A', points: 4, date: '2026-01-28', gamesCount: 2 });
  });

  it('bestDayAverage requires >= 5 games', () => {
    const inp = makeInput({
      users: [u('u1', 'A')],
      competitions: [c('cf', 'CL', '2026-01-01', '2026-06-01', 'COMPLETED')],
      games: [
        g('g1', 'cf', '2026-01-10', 1, 0),
        g('g2', 'cf', '2026-01-10', 1, 0),
        g('g3', 'cf', '2026-01-10', 1, 0),
        g('g4', 'cf', '2026-01-10', 1, 0),
        g('g5', 'cf', '2026-01-10', 1, 0),
        g('g6', 'cf', '2026-02-05', 1, 0),
      ],
      bets: [
        b('u1', 'g1', 3, 1, 0), b('u1', 'g2', 3, 1, 0), b('u1', 'g3', 3, 1, 0),
        b('u1', 'g4', 3, 1, 0), b('u1', 'g5', 3, 1, 0),  // 5 games on Jan 10 → avg 3
        b('u1', 'g6', 3, 1, 0),                           // 1 game on Feb 5 → excluded
      ],
    });
    const out = computeBilan(inp);
    expect(out.bestDayAverage).toHaveLength(1);
    expect(out.bestDayAverage[0].date).toBe('2026-01-10');
    expect(out.bestDayAverage[0].average).toBeCloseTo(3);
  });
});

describe('computeBilan — nobodyRightCount', () => {
  it('counts games where every bet is 0 points (and ignores games with no bets)', () => {
    const inp = makeInput({
      users: [u('u1', 'A'), u('u2', 'B')],
      competitions: [c('cf', 'CL', '2026-01-01', '2026-06-01', 'COMPLETED')],
      games: [
        g('g1', 'cf', '2026-01-10', 2, 1),  // nobody got it
        g('g2', 'cf', '2026-01-11', 1, 0),  // someone got it
        g('gX', 'cf', '2026-01-12', 0, 0),  // no bets → excluded
      ],
      bets: [
        b('u1', 'g1', 0, 1, 2),
        b('u2', 'g1', 0, 0, 2),
        b('u1', 'g2', 1, 2, 1),
        b('u2', 'g2', 0, 0, 2),
      ],
    });
    const out = computeBilan(inp);
    expect(out.nobodyRightCount).toBe(1);
    expect(out.nobodyRightGames).toHaveLength(1);
    expect(out.nobodyRightGames[0].homeScore).toBe(2);
  });
});

describe('computeBilan — top score / top prono', () => {
  it('picks the most predicted bet score and most frequent final score', () => {
    const inp = makeInput({
      competitions: [c('cf', 'CL', '2026-01-01', '2026-06-01', 'COMPLETED')],
      games: [
        g('g1', 'cf', '2026-01-10', 1, 1),
        g('g2', 'cf', '2026-01-11', 1, 1),
        g('g3', 'cf', '2026-01-12', 2, 0),
      ],
      bets: [
        b('u1', 'g1', 0, 2, 1),
        b('u1', 'g2', 0, 2, 1),
        b('u1', 'g3', 3, 2, 0),
      ],
    });
    const out = computeBilan(inp);
    expect(out.topBetScores[0].label).toBe('2-1');
    expect(out.topBetScores[0].count).toBe(2);
    expect(out.topActualScores[0].label).toBe('1-1');
    expect(out.topActualScores[0].count).toBe(2);
  });
});

describe('computeBilan — awards', () => {
  it('Roi du Toopil = user with most toopils, ties share rank', () => {
    const inp = makeInput({
      users: [u('u1', 'A'), u('u2', 'B'), u('u3', 'C')],
      competitions: [c('cf', 'CL', '2026-01-01', '2026-06-01', 'COMPLETED')],
      games: [
        g('g1', 'cf', '2026-01-10', 1, 0),
        g('g2', 'cf', '2026-01-11', 1, 0),
        g('g3', 'cf', '2026-01-12', 1, 0),
      ],
      bets: [
        b('u1', 'g1', 3, 1, 0), b('u1', 'g2', 3, 1, 0), b('u1', 'g3', 3, 1, 0),
        b('u2', 'g1', 3, 1, 0), b('u2', 'g2', 3, 1, 0), b('u2', 'g3', 3, 1, 0),
        b('u3', 'g1', 1, 0, 0),
      ],
    });
    const out = computeBilan(inp);
    const roi = out.awards.find(a => a.id === 'roi-toopil')!;
    expect(roi.nominees.slice(0, 2).map(n => n.userName)).toEqual(['A', 'B']);
    expect(roi.nominees[0].rank).toBe(1);
    expect(roi.nominees[1].rank).toBe(1); // tied
  });

  it('Distrait = count of a user\'s competition games with no bet from them', () => {
    const inp = makeInput({
      users: [u('u1', 'A'), u('u2', 'B')],
      competitions: [c('cf', 'CL', '2026-01-01', '2026-06-01', 'COMPLETED')],
      games: [
        g('g1', 'cf', '2026-01-10', 1, 0),
        g('g2', 'cf', '2026-01-11', 1, 0),
      ],
      bets: [b('u1', 'g1', 3, 1, 0)], // u1 missed g2, u2 missed both
      competitionUsers: [cu('cf', 'u1'), cu('cf', 'u2')],
    });
    const out = computeBilan(inp);
    const distrait = out.awards.find(a => a.id === 'distrait')!;
    expect(distrait.nominees[0]).toMatchObject({ userName: 'B', numericValue: 2 });
    expect(distrait.nominees[1]).toMatchObject({ userName: 'A', numericValue: 1 });
  });

  it('Chasseur de surprises = correct result against a unique majority prediction', () => {
    // Majority bet on home win, actual was away win → away bettors with points>=1 get credit.
    const inp = makeInput({
      users: [u('u1', 'A'), u('u2', 'B'), u('u3', 'C')],
      competitions: [c('cf', 'CL', '2026-01-01', '2026-06-01', 'COMPLETED')],
      games: [g('g1', 'cf', '2026-01-10', 0, 2)], // actual: away win
      bets: [
        b('u1', 'g1', 0, 1, 0),
        b('u2', 'g1', 0, 2, 0),
        b('u3', 'g1', 1, 0, 1), // predicted away, 1 pt → surprise
      ],
    });
    const out = computeBilan(inp);
    const chasseur = out.awards.find(a => a.id === 'chasseur')!;
    expect(chasseur.nominees[0]).toMatchObject({ userName: 'C', numericValue: 1 });
  });

  it('Chasseur does not count a bet whose +5 bonus total exceeds a mismatched outcome', () => {
    // Real case (PSG-Arsenal CL 25/26 final): Yann predicted 3-1 (H), game
    // ended 1-1 (D, decided on penalties), and Yann also picked PSG as final
    // winner so his bet got +5. His stored bet is 3-1 with 5 points. Under
    // the old `points >= 1` gate, that 5-pt H bet would wrongly count as a
    // surprise vs the H majority when actual is D. The new gate
    // (predicted-outcome === actual) correctly excludes it.
    const inp = makeInput({
      users: [u('u1', 'Yann'), u('u2', 'B'), u('u3', 'C')],
      competitions: [c('cf', 'CL', '2026-01-01', '2026-06-01', 'COMPLETED')],
      games: [g('g1', 'cf', '2026-05-30', 1, 1)], // actual: draw
      bets: [
        b('u1', 'g1', 5, 3, 1),  // H with bonus — predicted outcome ≠ actual
        b('u2', 'g1', 0, 3, 0),
        b('u3', 'g1', 0, 2, 1),
      ],
    });
    const out = computeBilan(inp);
    const chasseur = out.awards.find(a => a.id === 'chasseur')!;
    expect(chasseur.nominees).toEqual([]); // all three predicted H, nobody D
  });

  it('Prono le plus fou ranks winning bets by (total goals desc, diff desc) — unique winner', () => {
    // Only bets whose outcome matches the final (right result) count — a
    // wild bet that lost isn't a crazy prediction, it's just wrong. Each
    // game below is a home win, and each bet picks the home team to win so
    // every nominee qualifies on score alone (the b.points column is ignored).
    const inp = makeInput({
      users: [u('u1', 'A'), u('u2', 'B'), u('u3', 'C'), u('u4', 'D'), u('u5', 'E')],
      competitions: [c('cf', 'CL', '2026-01-01', '2026-06-01', 'COMPLETED')],
      games: [
        g('g1', 'cf', '2026-01-10', 1, 0),
        g('g2', 'cf', '2026-01-11', 1, 0),
        g('g3', 'cf', '2026-01-12', 1, 0),
        g('g4', 'cf', '2026-01-13', 1, 0),
        g('g5', 'cf', '2026-01-14', 1, 0),
      ],
      bets: [
        b('u1', 'g1', 1, 4, 3), // 7 goals, diff 1
        b('u2', 'g2', 1, 6, 1), // 7 goals, diff 5
        b('u3', 'g3', 1, 7, 0), // 7 goals, diff 7
        b('u4', 'g4', 1, 6, 0), // 6 goals, diff 6
        b('u5', 'g5', 1, 5, 1), // 6 goals, diff 4
      ],
    });
    const out = computeBilan(inp);
    const prono = out.awards.find(a => a.id === 'prono-fou')!;
    // Rank by (tot desc, diff desc), each step increments rank → no ties here.
    expect(prono.nominees.map(n => [n.userName, n.value, n.rank])).toEqual([
      ['C', '7 buts · 7-0', 1],
      ['B', '7 buts · 6-1', 2],
      ['A', '7 buts · 4-3', 3],
      ['D', '6 buts · 6-0', 4],
    ]);
  });

  it('Prono le plus fou still shares rank when total AND diff both match', () => {
    const inp = makeInput({
      users: [u('u1', 'A'), u('u2', 'B')],
      competitions: [c('cf', 'CL', '2026-01-01', '2026-06-01', 'COMPLETED')],
      games: [g('g1', 'cf', '2026-01-10', 0, 0), g('g2', 'cf', '2026-01-11', 0, 0)],
      bets: [
        b('u1', 'g1', 0, 4, 3),  // 7 goals, diff 1
        b('u2', 'g2', 0, 4, 3),  // 7 goals, diff 1
      ],
    });
    const out = computeBilan(inp);
    const prono = out.awards.find(a => a.id === 'prono-fou')!;
    expect(prono.nominees.every(n => n.rank === 1)).toBe(true);
  });

  it('Abonné au podium = count of 3rd places across in-year competitions', () => {
    const inp = makeInput({
      users: [u('u1', 'A'), u('u2', 'B'), u('u3', 'C')],
      competitions: [
        c('c1', 'C1', '2026-01-01', '2026-02-01', 'COMPLETED'),
        c('c2', 'C2', '2026-03-01', '2026-04-01', 'COMPLETED'),
      ],
      games: [
        g('g1', 'c1', '2026-01-10', 1, 0),
        g('g2', 'c2', '2026-03-10', 1, 0),
      ],
      bets: [
        b('u1', 'g1', 3, 1, 0), b('u2', 'g1', 1, 2, 1), b('u3', 'g1', 0, 0, 1),
        b('u1', 'g2', 3, 1, 0), b('u2', 'g2', 1, 2, 1), b('u3', 'g2', 0, 0, 1),
      ],
      competitionUsers: [cu('c1', 'u1'), cu('c1', 'u2'), cu('c1', 'u3'), cu('c2', 'u1'), cu('c2', 'u2'), cu('c2', 'u3')],
    });
    const out = computeBilan(inp);
    const podium3 = out.awards.find(a => a.id === 'podium')!;
    // C was 3rd in both c1 and c2.
    expect(podium3.nominees[0]).toMatchObject({ userName: 'C', numericValue: 2 });
  });
});

describe('computeBilan — personals', () => {
  it('reports rank, points, toopils and best day for every user', () => {
    const inp = makeInput({
      users: [u('u1', 'A'), u('u2', 'B')],
      competitions: [c('cf', 'CL', '2026-01-01', '2026-06-01', 'COMPLETED')],
      games: [
        g('g1', 'cf', '2026-01-10', 1, 0),
        g('g2', 'cf', '2026-01-11', 1, 0),
      ],
      bets: [
        b('u1', 'g1', 3, 1, 0), b('u1', 'g2', 1, 2, 1),
        b('u2', 'g1', 1, 2, 0), b('u2', 'g2', 0, 0, 2),
      ],
    });
    const out = computeBilan(inp);
    expect(out.personals.u1).toMatchObject({
      points: 4, toopils: 1, rank: 1, totalPlayers: 2,
      bestDay: { date: '2026-01-10', points: 3, gamesCount: 1 },
    });
    expect(out.personals.u2).toMatchObject({ rank: 2, points: 1, toopils: 0 });
  });
});
