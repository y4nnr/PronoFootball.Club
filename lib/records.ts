/**
 * Pure computation for the "Records" section of the stats page.
 *
 * Scope rules the API endpoint enforces before passing data in:
 *   - FOOTBALL competitions only (RUGBY excluded).
 *   - Competition.startDate >= RECORDS_SCOPE_START_DATE (see constant below).
 *   - Game.status = 'FINISHED'.
 *   - No placeholder-team games (same filter as ranking-evolution).
 *   - Points are Bet.points as stored (football: 3 exact, 1 correct outcome, 0 otherwise).
 *
 * Everything in this module is side-effect-free: give it the already-scoped games,
 * bets, competition-users, competitions and user-name lookup and it returns the
 * per-record aggregates the UI shows. One single pass over the data is enough.
 */

/** Earliest competition start date included in the Records scope. UCL 25/26 kicked off
 *  on 2025-09-15; older competitions did not record exact-score/correct-outcome
 *  points reliably enough for cross-competition records. Change this one constant
 *  to widen or narrow the scope. */
export const RECORDS_SCOPE_START_DATE = new Date('2025-09-15T00:00:00.000Z');

// ---------- Input shapes --------------------------------------------------

export interface RecordsInputGame {
  id: string;
  competitionId: string;
  date: Date;
  homeScore: number;
  awayScore: number;
}

export interface RecordsInputBet {
  userId: string;
  gameId: string;
  points: number;
  score1: number;
  score2: number;
}

export interface RecordsInputCompetitionUser {
  userId: string;
  competitionId: string;
}

export interface RecordsInputCompetition {
  id: string;
  name: string;
  status: string; // 'COMPLETED' | 'ACTIVE' | 'UPCOMING' etc.
  logo: string | null;
  startDate: Date;
}

export interface RecordsInputUser {
  id: string;
  name: string;
  profilePictureUrl: string | null;
}

export interface RecordsInput {
  games: ReadonlyArray<RecordsInputGame>;
  bets: ReadonlyArray<RecordsInputBet>;
  competitionUsers: ReadonlyArray<RecordsInputCompetitionUser>;
  competitions: ReadonlyArray<RecordsInputCompetition>;
  users: ReadonlyArray<RecordsInputUser>;
}

// ---------- Output shapes -------------------------------------------------

export interface PlayerRef {
  userId: string;
  userName: string;
  profilePictureUrl: string | null;
}

export interface CompetitionRef {
  id: string;
  name: string;
  logo: string | null;
}

export interface DayRecord extends PlayerRef {
  competition: CompetitionRef;
  date: string;          // ISO yyyy-mm-dd
  points: number;
  betsPlaced: number;
  gamesCount: number;
  rank: number;
}

export interface WorstDayRecord extends DayRecord {
  pointsPerBet: number;  // = points / betsPlaced (betsPlaced >= 5 by construction)
}

export interface RunRecord extends PlayerRef {
  competition: CompetitionRef;
  startDate: string;     // ISO
  endDate: string;       // ISO
  length: number;        // matchdays (positions) or games (scoring-run)
  rank: number;
}

export interface CountRecord extends PlayerRef {
  competition?: CompetitionRef; // set only when the record is competition-scoped
  count: number;
  rank: number;
  /** For "lone exact": most-recent qualifying date, iso yyyy-mm-dd. */
  mostRecentDate?: string;
}

export interface DayExactRecord extends PlayerRef {
  competition: CompetitionRef;
  date: string;
  exactScores: number;
  betsPlaced: number;
  rank: number;
}

export interface PositionChangeRecord extends PlayerRef {
  competition: CompetitionRef;
  fromDate: string;      // iso of the previous matchday
  toDate: string;        // iso of the matchday where the change was observed
  fromPosition: number;
  toPosition: number;
  delta: number;         // fromPosition - toPosition (positive = climbed)
  rank: number;
}

export interface AverageRecord extends PlayerRef {
  competition: CompetitionRef;
  points: number;
  betsPlaced: number;
  gamesCount: number;
  average: number;       // points / betsPlaced
  rank: number;
}

export interface ForgottenRecord extends PlayerRef {
  competition: CompetitionRef;
  forgotten: number;
  gamesCount: number;
  rank: number;
}

export interface ComebackRecord extends PlayerRef {
  competition: CompetitionRef;
  worstPosition: number;      // the lowest (= worst) position they ever held during the comp
  worstPositionDate: string;  // iso of the matchday where that worst position was recorded
}

export interface RecordsOutput {
  scope: {
    startDate: string;        // iso of RECORDS_SCOPE_START_DATE
    competitionIds: string[];
    computedAt: string;       // iso of now
  };
  bestDays: DayRecord[];
  worstDays: WorstDayRecord[];
  leaderRuns: RunRecord[];
  lastRuns: RunRecord[];
  mostExactInOneDay: DayExactRecord[];
  loneExact: CountRecord[];
  upsetHunters: CountRecord[];
  biggestClimbs: PositionChangeRecord[];
  biggestFalls: PositionChangeRecord[];
  bestCompetitionAverages: AverageRecord[];
  forgottenBets: ForgottenRecord[];
  comebacks: ComebackRecord[];
}

// ---------- Small helpers -------------------------------------------------

type Outcome = 'H' | 'D' | 'A';

export function outcomeFromScore(home: number, away: number): Outcome {
  if (home > away) return 'H';
  if (home < away) return 'A';
  return 'D';
}

/** ISO calendar date (UTC) of a timestamp, matching ranking-evolution's bucketing. */
export function dayKey(d: Date): string {
  return d.toISOString().split('T')[0];
}

/** Keep the top N entries by a comparator, INCLUDING ties at the Nth rank. Ties share rank. */
export function topNWithTies<T>(
  items: ReadonlyArray<T>,
  cmp: (a: T, b: T) => number,
  n: number
): Array<T & { rank: number }> {
  const sorted = items.slice().sort(cmp);
  const out: Array<T & { rank: number }> = [];
  let rank = 0;
  let placed = 0;
  let lastKey: T | null = null;
  for (const item of sorted) {
    if (lastKey === null || cmp(item, lastKey) !== 0) {
      rank = placed + 1; // new rank = (items placed so far) + 1
    }
    if (rank > n) break;
    out.push({ ...item, rank });
    placed++;
    lastKey = item;
  }
  return out;
}

// ---------- Main entry point ----------------------------------------------

export function computeRecords(input: RecordsInput, now: Date = new Date()): RecordsOutput {
  const { games, bets, competitionUsers, competitions, users } = input;

  const competitionById = new Map(competitions.map(c => [c.id, c]));
  const userById = new Map(users.map(u => [u.id, u]));
  const gameById = new Map(games.map(g => [g.id, g]));

  const asPlayerRef = (userId: string): PlayerRef => {
    const u = userById.get(userId);
    return {
      userId,
      userName: u?.name ?? 'Inconnu',
      profilePictureUrl: u?.profilePictureUrl ?? null,
    };
  };
  const asCompetitionRef = (competitionId: string): CompetitionRef => {
    const c = competitionById.get(competitionId);
    return {
      id: competitionId,
      name: c?.name ?? 'Compétition',
      logo: c?.logo ?? null,
    };
  };

  // Group games by competition, sorted by date asc — the backbone for every
  // competition-walked record.
  const gamesByCompetition = new Map<string, RecordsInputGame[]>();
  for (const g of games) {
    const arr = gamesByCompetition.get(g.competitionId);
    if (arr) arr.push(g);
    else gamesByCompetition.set(g.competitionId, [g]);
  }
  for (const arr of Array.from(gamesByCompetition.values())) {
    arr.sort((a, b) => a.date.getTime() - b.date.getTime());
  }

  // Group bets by gameId for fast lookup; and by (userId, competitionId).
  const betsByGame = new Map<string, RecordsInputBet[]>();
  const betsByUserCompetition = new Map<string, RecordsInputBet[]>();
  for (const b of bets) {
    const g = gameById.get(b.gameId);
    if (!g) continue; // guard: bet on an out-of-scope game
    const list = betsByGame.get(b.gameId);
    if (list) list.push(b);
    else betsByGame.set(b.gameId, [b]);
    const ucKey = `${b.userId}|${g.competitionId}`;
    const ucList = betsByUserCompetition.get(ucKey);
    if (ucList) ucList.push(b);
    else betsByUserCompetition.set(ucKey, [b]);
  }

  // Competition users as a quick (competitionId) → Set<userId>.
  const usersByCompetition = new Map<string, Set<string>>();
  for (const cu of competitionUsers) {
    const set = usersByCompetition.get(cu.competitionId);
    if (set) set.add(cu.userId);
    else usersByCompetition.set(cu.competitionId, new Set([cu.userId]));
  }

  // ---------- Record 1 & 2: best day / worst day (per user per day per comp) --
  // Group every bet by (userId, dayKey, competitionId).
  type DayAgg = {
    userId: string;
    competitionId: string;
    dateKey: string;
    points: number;
    betsPlaced: number;
    gamesCount: number;
    exactScores: number;
  };
  const dayAggs = new Map<string, DayAgg>(); // key = userId|competitionId|dateKey

  // We also want gamesCount per (competitionId, dateKey) — the number of in-scope
  // games played that day in that comp, regardless of who bet.
  const gamesCountByDay = new Map<string, number>(); // key = competitionId|dateKey
  for (const g of games) {
    const key = `${g.competitionId}|${dayKey(g.date)}`;
    gamesCountByDay.set(key, (gamesCountByDay.get(key) ?? 0) + 1);
  }

  for (const b of bets) {
    const g = gameById.get(b.gameId);
    if (!g) continue;
    const dk = dayKey(g.date);
    const key = `${b.userId}|${g.competitionId}|${dk}`;
    let agg = dayAggs.get(key);
    if (!agg) {
      agg = {
        userId: b.userId,
        competitionId: g.competitionId,
        dateKey: dk,
        points: 0,
        betsPlaced: 0,
        gamesCount: gamesCountByDay.get(`${g.competitionId}|${dk}`) ?? 0,
        exactScores: 0,
      };
      dayAggs.set(key, agg);
    }
    agg.points += b.points;
    agg.betsPlaced += 1;
    if (b.points === 3) agg.exactScores += 1;
  }

  const dayAggList = Array.from(dayAggs.values());

  const bestDays: DayRecord[] = topNWithTies(
    dayAggList.map(a => ({ ...a, _ppb: a.betsPlaced === 0 ? 0 : a.points / a.betsPlaced })),
    (a, b) => b.points - a.points || b._ppb - a._ppb, // break ties by ppb to be stable
    5,
  ).map(a => ({
    ...asPlayerRef(a.userId),
    competition: asCompetitionRef(a.competitionId),
    date: a.dateKey,
    points: a.points,
    betsPlaced: a.betsPlaced,
    gamesCount: a.gamesCount,
    rank: a.rank,
  }));

  const worstDayPool = dayAggList
    .filter(a => a.betsPlaced >= 5)
    .map(a => ({ ...a, pointsPerBet: a.points / a.betsPlaced }));
  const worstDays: WorstDayRecord[] = topNWithTies(
    worstDayPool,
    (a, b) => a.pointsPerBet - b.pointsPerBet || a.points - b.points,
    5,
  ).map(a => ({
    ...asPlayerRef(a.userId),
    competition: asCompetitionRef(a.competitionId),
    date: a.dateKey,
    points: a.points,
    betsPlaced: a.betsPlaced,
    gamesCount: a.gamesCount,
    pointsPerBet: a.pointsPerBet,
    rank: a.rank,
  }));

  // ---------- Record 3 & 4: longest run as leader / in last place -----------
  // For each competition, walk matchdays (calendar-date groups) chronologically.
  // Track per-user cumulative points. After each matchday, current leader(s) and
  // last(s) are the users tied for the top / bottom cumulative points. Extend
  // each user's streak if they were among the leaders (resp. last) at this
  // matchday, otherwise close it.
  type OpenRun = { startDate: string; length: number };
  const leaderRunsRaw: Array<{
    userId: string; competitionId: string; startDate: string; endDate: string; length: number;
  }> = [];
  const lastRunsRaw: typeof leaderRunsRaw = [];

  for (const [competitionId, compGames] of Array.from(gamesByCompetition.entries())) {
    const participants = usersByCompetition.get(competitionId) ?? new Set<string>();
    if (participants.size === 0) continue;
    const participantIds = Array.from(participants);

    // Group matchday games by day
    const matchdays: Array<{ dateKey: string; games: RecordsInputGame[] }> = [];
    let curDayKey = '';
    for (const g of compGames) {
      const dk = dayKey(g.date);
      if (dk !== curDayKey) {
        matchdays.push({ dateKey: dk, games: [] });
        curDayKey = dk;
      }
      matchdays[matchdays.length - 1].games.push(g);
    }

    const cumPoints = new Map<string, number>();
    for (const uid of participantIds) cumPoints.set(uid, 0);

    const leaderOpen = new Map<string, OpenRun>();
    const lastOpen = new Map<string, OpenRun>();

    const closeRun = (userId: string, open: Map<string, OpenRun>, out: typeof leaderRunsRaw, endDate: string) => {
      const run = open.get(userId);
      if (!run) return;
      out.push({ userId, competitionId, startDate: run.startDate, endDate, length: run.length });
      open.delete(userId);
    };

    for (const md of matchdays) {
      for (const g of md.games) {
        const gBets = betsByGame.get(g.id);
        if (!gBets) continue;
        for (const b of gBets) {
          cumPoints.set(b.userId, (cumPoints.get(b.userId) ?? 0) + b.points);
        }
      }

      const participantPoints: Array<[string, number]> = [];
      for (const uid of participantIds) {
        participantPoints.push([uid, cumPoints.get(uid) ?? 0]);
      }
      const topPts = Math.max.apply(null, participantPoints.map(p => p[1]));
      const bottomPts = Math.min.apply(null, participantPoints.map(p => p[1]));
      const leaders = new Set<string>(participantPoints.filter(p => p[1] === topPts).map(p => p[0]));
      const lasts = new Set<string>(participantPoints.filter(p => p[1] === bottomPts).map(p => p[0]));

      // Leader run bookkeeping
      for (const uid of participantIds) {
        const inLeaders = leaders.has(uid);
        const open = leaderOpen.get(uid);
        if (inLeaders) {
          if (open) {
            open.length += 1;
          } else {
            leaderOpen.set(uid, { startDate: md.dateKey, length: 1 });
          }
        } else if (open) {
          // Run closes at the previous matchday — endDate was set on the previous iteration.
          closeRun(uid, leaderOpen, leaderRunsRaw, (open as any).endDate ?? open.startDate);
        }
      }
      // Advance each still-open leader run's endDate to this matchday — start stays fixed.
      for (const uid of Array.from(leaders)) {
        const open = leaderOpen.get(uid);
        if (open) (open as any).endDate = md.dateKey;
      }

      // Last-place run bookkeeping (mirror)
      for (const uid of participantIds) {
        const inLasts = lasts.has(uid);
        const open = lastOpen.get(uid);
        if (inLasts) {
          if (open) {
            open.length += 1;
          } else {
            lastOpen.set(uid, { startDate: md.dateKey, length: 1 });
          }
        } else if (open) {
          closeRun(uid, lastOpen, lastRunsRaw, (open as any).endDate ?? open.startDate);
        }
      }
      for (const uid of Array.from(lasts)) {
        const open = lastOpen.get(uid);
        if (open) (open as any).endDate = md.dateKey;
      }
    }

    // Close all still-open runs at the last matchday.
    const lastMatchdayKey = matchdays.length > 0 ? matchdays[matchdays.length - 1].dateKey : '';
    for (const [uid, open] of Array.from(leaderOpen.entries())) {
      leaderRunsRaw.push({ userId: uid, competitionId, startDate: open.startDate, endDate: (open as any).endDate ?? lastMatchdayKey, length: open.length });
    }
    for (const [uid, open] of Array.from(lastOpen.entries())) {
      lastRunsRaw.push({ userId: uid, competitionId, startDate: open.startDate, endDate: (open as any).endDate ?? lastMatchdayKey, length: open.length });
    }
  }

  const toRunRecord = (r: { userId: string; competitionId: string; startDate: string; endDate: string; length: number }) => ({
    ...asPlayerRef(r.userId),
    competition: asCompetitionRef(r.competitionId),
    startDate: r.startDate,
    endDate: r.endDate,
    length: r.length,
  });

  const leaderRuns: RunRecord[] = topNWithTies(
    leaderRunsRaw,
    (a, b) => b.length - a.length,
    5,
  ).map(r => ({ ...toRunRecord(r), rank: r.rank }));
  const lastRuns: RunRecord[] = topNWithTies(
    lastRunsRaw,
    (a, b) => b.length - a.length,
    5,
  ).map(r => ({ ...toRunRecord(r), rank: r.rank }));

  // Record 5 removed on purpose: per-game runs are meaningless when many games of a
  // day are played at the same kickoff. "Most exact scores in one day" below covers
  // the same intent at the matchday grain, which matches how points are scored.

  // ---------- Record 6: most exact scores in one day -----------------------
  const mostExactInOneDay: DayExactRecord[] = topNWithTies(
    dayAggList.filter(a => a.exactScores > 0),
    (a, b) => b.exactScores - a.exactScores || b.betsPlaced - a.betsPlaced,
    5,
  ).map(a => ({
    ...asPlayerRef(a.userId),
    competition: asCompetitionRef(a.competitionId),
    date: a.dateKey,
    exactScores: a.exactScores,
    betsPlaced: a.betsPlaced,
    rank: a.rank,
  }));

  // ---------- Record 7: lone exact score (across scope) --------------------
  // For every game: if exactly one bettor got the exact score, credit that user.
  const loneExactByUser = new Map<string, { count: number; mostRecent: string }>();
  for (const [gameId, gBets] of Array.from(betsByGame.entries())) {
    const exacts = gBets.filter(b => b.points === 3);
    if (exacts.length !== 1) continue;
    const b = exacts[0];
    const g = gameById.get(gameId)!;
    const dk = dayKey(g.date);
    const prev = loneExactByUser.get(b.userId);
    if (prev) {
      prev.count += 1;
      if (dk > prev.mostRecent) prev.mostRecent = dk;
    } else {
      loneExactByUser.set(b.userId, { count: 1, mostRecent: dk });
    }
  }
  const loneExact: CountRecord[] = topNWithTies(
    Array.from(loneExactByUser.entries()).map(([userId, v]) => ({ userId, count: v.count, mostRecent: v.mostRecent })),
    (a, b) => b.count - a.count,
    5,
  ).map(a => ({ ...asPlayerRef(a.userId), count: a.count, mostRecentDate: a.mostRecent, rank: a.rank }));

  // ---------- Record 8: upset hunter ---------------------------------------
  // Per game: majority (plurality) predicted outcome among all bettors. 3-way tie →
  // no majority, skip the game. Then: a bet with points >= 1 whose predicted outcome
  // is NOT the majority is an upset.
  const upsetByUser = new Map<string, number>();
  for (const [gameId, gBets] of Array.from(betsByGame.entries())) {
    const counts: Record<Outcome, number> = { H: 0, D: 0, A: 0 };
    for (const b of gBets) counts[outcomeFromScore(b.score1, b.score2)]++;
    let topCount = 0;
    let majority: Outcome | null = null;
    let tie = false;
    (['H', 'D', 'A'] as const).forEach(o => {
      if (counts[o] > topCount) { topCount = counts[o]; majority = o; tie = false; }
      else if (counts[o] === topCount && topCount > 0) { tie = true; }
    });
    if (!majority || tie) continue; // no clear plurality
    for (const b of gBets) {
      if (b.points < 1) continue;
      const predicted = outcomeFromScore(b.score1, b.score2);
      if (predicted === majority) continue;
      upsetByUser.set(b.userId, (upsetByUser.get(b.userId) ?? 0) + 1);
    }
    void gameId;
  }
  const upsetHunters: CountRecord[] = topNWithTies(
    Array.from(upsetByUser.entries()).map(([userId, count]) => ({ userId, count })),
    (a, b) => b.count - a.count,
    5,
  ).map(a => ({ ...asPlayerRef(a.userId), count: a.count, rank: a.rank }));

  // ---------- Record 9: biggest climb / fall in one day --------------------
  // Per competition, compute standings after each matchday, then compare to the
  // previous matchday. Positions share rank on ties (1,1,3).
  const climbsRaw: Array<{ userId: string; competitionId: string; fromDate: string; toDate: string; fromPosition: number; toPosition: number; delta: number }> = [];

  for (const [competitionId, compGames] of Array.from(gamesByCompetition.entries())) {
    const participants = usersByCompetition.get(competitionId) ?? new Set<string>();
    if (participants.size === 0) continue;
    const participantIds = Array.from(participants);

    // Group by matchday
    const matchdays: Array<{ dateKey: string; games: RecordsInputGame[] }> = [];
    let curDayKey = '';
    for (const g of compGames) {
      const dk = dayKey(g.date);
      if (dk !== curDayKey) {
        matchdays.push({ dateKey: dk, games: [] });
        curDayKey = dk;
      }
      matchdays[matchdays.length - 1].games.push(g);
    }

    const cum = new Map<string, number>();
    for (const uid of participantIds) cum.set(uid, 0);

    const positionAt = (): Map<string, number> => {
      // Rank with ties: users sorted desc by points; two users at same points share rank.
      const arr = Array.from(cum.entries()).sort((a, b) => b[1] - a[1]);
      const positions = new Map<string, number>();
      let position = 0;
      let placed = 0;
      let lastPts = Number.POSITIVE_INFINITY;
      for (const [uid, pts] of arr) {
        if (pts !== lastPts) {
          position = placed + 1;
          lastPts = pts;
        }
        positions.set(uid, position);
        placed++;
      }
      return positions;
    };

    let prevPositions: Map<string, number> | null = null;
    let prevDateKey = '';
    for (const md of matchdays) {
      for (const g of md.games) {
        const gBets = betsByGame.get(g.id);
        if (!gBets) continue;
        for (const b of gBets) {
          cum.set(b.userId, (cum.get(b.userId) ?? 0) + b.points);
        }
      }
      const positions = positionAt();
      if (prevPositions) {
        for (const uid of participantIds) {
          const from = prevPositions.get(uid) ?? positions.size;
          const to = positions.get(uid) ?? positions.size;
          const delta = from - to;
          if (delta === 0) continue;
          climbsRaw.push({ userId: uid, competitionId, fromDate: prevDateKey, toDate: md.dateKey, fromPosition: from, toPosition: to, delta });
        }
      }
      prevPositions = positions;
      prevDateKey = md.dateKey;
    }
  }

  const biggestClimbs: PositionChangeRecord[] = topNWithTies(
    climbsRaw.filter(c => c.delta > 0),
    (a, b) => b.delta - a.delta,
    5,
  ).map(c => ({ ...asPlayerRef(c.userId), competition: asCompetitionRef(c.competitionId), fromDate: c.fromDate, toDate: c.toDate, fromPosition: c.fromPosition, toPosition: c.toPosition, delta: c.delta, rank: c.rank }));
  const biggestFalls: PositionChangeRecord[] = topNWithTies(
    climbsRaw.filter(c => c.delta < 0),
    (a, b) => a.delta - b.delta,
    5,
  ).map(c => ({ ...asPlayerRef(c.userId), competition: asCompetitionRef(c.competitionId), fromDate: c.fromDate, toDate: c.toDate, fromPosition: c.fromPosition, toPosition: c.toPosition, delta: c.delta, rank: c.rank }));

  // ---------- Record 10: best competition average --------------------------
  // Per (userId, competitionId): points, bets, comp's games. Require bets >= 0.5 * games.
  const averagesRaw: Array<{ userId: string; competitionId: string; points: number; betsPlaced: number; gamesCount: number; average: number }> = [];
  for (const [competitionId, compGames] of Array.from(gamesByCompetition.entries())) {
    const participants = usersByCompetition.get(competitionId) ?? new Set<string>();
    const totalGames = compGames.length;
    if (totalGames === 0) continue;
    for (const uid of Array.from(participants)) {
      const compBets = (betsByUserCompetition.get(`${uid}|${competitionId}`) ?? []);
      const bets = compBets.length;
      if (bets === 0) continue;
      if (bets < 0.5 * totalGames) continue;
      const points = compBets.reduce((s, b) => s + b.points, 0);
      averagesRaw.push({ userId: uid, competitionId, points, betsPlaced: bets, gamesCount: totalGames, average: points / bets });
    }
  }
  const bestCompetitionAverages: AverageRecord[] = topNWithTies(
    averagesRaw,
    (a, b) => b.average - a.average,
    5,
  ).map(a => ({ ...asPlayerRef(a.userId), competition: asCompetitionRef(a.competitionId), points: a.points, betsPlaced: a.betsPlaced, gamesCount: a.gamesCount, average: a.average, rank: a.rank }));

  // ---------- Record 11: forgotten bets ------------------------------------
  const forgottenRaw: Array<{ userId: string; competitionId: string; forgotten: number; gamesCount: number }> = [];
  for (const [competitionId, compGames] of Array.from(gamesByCompetition.entries())) {
    const participants = usersByCompetition.get(competitionId) ?? new Set<string>();
    const totalGames = compGames.length;
    for (const uid of Array.from(participants)) {
      const betsCount = (betsByUserCompetition.get(`${uid}|${competitionId}`) ?? []).length;
      const forgotten = totalGames - betsCount;
      if (forgotten <= 0) continue;
      forgottenRaw.push({ userId: uid, competitionId, forgotten, gamesCount: totalGames });
    }
  }
  const forgottenBets: ForgottenRecord[] = topNWithTies(
    forgottenRaw,
    (a, b) => b.forgotten - a.forgotten,
    5,
  ).map(f => ({ ...asPlayerRef(f.userId), competition: asCompetitionRef(f.competitionId), forgotten: f.forgotten, gamesCount: f.gamesCount, rank: f.rank }));

  // ---------- Record 12: comebacks -----------------------------------------
  const comebacks: ComebackRecord[] = [];
  for (const [competitionId, compGames] of Array.from(gamesByCompetition.entries())) {
    const comp = competitionById.get(competitionId);
    if (!comp || comp.status !== 'COMPLETED') continue;
    const participants = usersByCompetition.get(competitionId) ?? new Set<string>();
    if (participants.size === 0) continue;
    const participantIds = Array.from(participants);

    // Rebuild per-matchday standings to find positions over time and the winner.
    const matchdays: Array<{ dateKey: string; games: RecordsInputGame[] }> = [];
    let curDayKey = '';
    for (const g of compGames) {
      const dk = dayKey(g.date);
      if (dk !== curDayKey) {
        matchdays.push({ dateKey: dk, games: [] });
        curDayKey = dk;
      }
      matchdays[matchdays.length - 1].games.push(g);
    }

    const cum = new Map<string, number>();
    for (const uid of participantIds) cum.set(uid, 0);
    const timeline: Array<{ dateKey: string; positions: Map<string, number>; lastSet: Set<string> }> = [];
    for (const md of matchdays) {
      for (const g of md.games) {
        const gBets = betsByGame.get(g.id);
        if (!gBets) continue;
        for (const b of gBets) {
          cum.set(b.userId, (cum.get(b.userId) ?? 0) + b.points);
        }
      }
      const arr = Array.from(cum.entries()).sort((a, b) => b[1] - a[1]);
      const positions = new Map<string, number>();
      let position = 0;
      let placed = 0;
      let lastPts = Number.POSITIVE_INFINITY;
      for (const [uid, pts] of arr) {
        if (pts !== lastPts) { position = placed + 1; lastPts = pts; }
        positions.set(uid, position);
        placed++;
      }
      const cumValues = Array.from(cum.values());
      const bottomPts = Math.min.apply(null, cumValues);
      const lastSet = new Set<string>();
      for (const [uid, pts] of Array.from(cum.entries())) if (pts === bottomPts) lastSet.add(uid);
      timeline.push({ dateKey: md.dateKey, positions, lastSet });
    }

    // Winner = user with max final cumulative points. Tie: skip (no single winner).
    const finalArr = Array.from(cum.entries()).sort((a, b) => b[1] - a[1]);
    if (finalArr.length < 2) continue;
    if (finalArr[0][1] === finalArr[1][1]) continue;
    const winnerId = finalArr[0][0];

    // Find the matchday where the winner held the lowest (worst = highest number) position.
    let worstPosition = -Infinity;
    let worstPositionDate = '';
    let everLast = false;
    for (const t of timeline) {
      const pos = t.positions.get(winnerId) ?? participants.size;
      if (t.lastSet.has(winnerId)) everLast = true;
      if (pos > worstPosition) { worstPosition = pos; worstPositionDate = t.dateKey; }
    }
    if (!everLast) continue;

    comebacks.push({
      ...asPlayerRef(winnerId),
      competition: asCompetitionRef(competitionId),
      worstPosition,
      worstPositionDate,
    });
  }

  return {
    scope: {
      startDate: RECORDS_SCOPE_START_DATE.toISOString().split('T')[0],
      competitionIds: Array.from(gamesByCompetition.keys()),
      computedAt: now.toISOString(),
    },
    bestDays,
    worstDays,
    leaderRuns,
    lastRuns,
    mostExactInOneDay,
    loneExact,
    upsetHunters,
    biggestClimbs,
    biggestFalls,
    bestCompetitionAverages,
    forgottenBets,
    comebacks,
  };
}
