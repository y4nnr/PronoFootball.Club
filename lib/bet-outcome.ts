/**
 * Classify a bet against the final score of its game, independently of the points it earned.
 *
 * Points can't be used for this: rugby awards 3 points for a prediction within 5 points of the
 * score (not an exact score), and final bets carry the +5 champion bonus on top (5, 6 or 8 points).
 *
 *   'exact'  — predicted score equals the final score
 *   'result' — right outcome (home win / draw / away win) but not the exact score (a "1-N-2")
 *   'wrong'  — wrong outcome
 *   null     — game not finished yet (a live score never counts)
 */
export type BetOutcome = 'exact' | 'result' | 'wrong' | null;

export function classifyBet(
  bet: { score1: number; score2: number },
  game: { status?: string; homeScore: number | null; awayScore: number | null }
): BetOutcome {
  if (game.status !== undefined && game.status !== 'FINISHED') return null;
  if (game.homeScore == null || game.awayScore == null) return null;
  if (bet.score1 === game.homeScore && bet.score2 === game.awayScore) return 'exact';
  return Math.sign(bet.score1 - bet.score2) === Math.sign(game.homeScore - game.awayScore)
    ? 'result'
    : 'wrong';
}

type StreakBet = { gameId: string; score1: number; score2: number; game: { date: Date | string; status?: string; homeScore: number | null; awayScore: number | null } };

/**
 * Longest runs of consecutive bets (chronological) with a right outcome ("série de points") and with
 * an exact score. A game the user forgot to bet on doesn't break a run: only placed bets count.
 * Games with the same kickoff are ordered by game id, so the result never depends on row order.
 */
export function calculateStreaks(bets: StreakBet[]) {
  const sorted = bets
    .filter(b => classifyBet(b, b.game) !== null)
    .sort((a, b) =>
      new Date(a.game.date).getTime() - new Date(b.game.date).getTime() ||
      (a.gameId < b.gameId ? -1 : a.gameId > b.gameId ? 1 : 0)
    );

  const best = { points: { len: 0, start: null as Date | null, end: null as Date | null },
                 exact: { len: 0, start: null as Date | null, end: null as Date | null } };
  let pointsRun = 0, pointsStart: Date | null = null;
  let exactRun = 0, exactStart: Date | null = null;

  for (const bet of sorted) {
    const date = new Date(bet.game.date);
    const outcome = classifyBet(bet, bet.game);

    if (outcome === 'exact' || outcome === 'result') {
      if (pointsRun === 0) pointsStart = date;
      pointsRun++;
      if (pointsRun > best.points.len) best.points = { len: pointsRun, start: pointsStart, end: date };
    } else {
      pointsRun = 0;
    }

    if (outcome === 'exact') {
      if (exactRun === 0) exactStart = date;
      exactRun++;
      if (exactRun > best.exact.len) best.exact = { len: exactRun, start: exactStart, end: date };
    } else {
      exactRun = 0;
    }
  }

  return {
    longestStreak: best.points.len,
    longestStreakStart: best.points.start,
    longestStreakEnd: best.points.end,
    exactScoreStreak: best.exact.len,
    exactStreakStart: best.exact.start,
    exactStreakEnd: best.exact.end,
  };
}

/** Counts of exact scores, 1-N-2 (right outcome, not exact) and all right outcomes. */
export function countOutcomes(bets: Array<{ score1: number; score2: number; game: { status?: string; homeScore: number | null; awayScore: number | null } }>) {
  let exactScores = 0, correctOutcomes = 0;
  for (const bet of bets) {
    const outcome = classifyBet(bet, bet.game);
    if (outcome === 'exact') exactScores++;
    else if (outcome === 'result') correctOutcomes++;
  }
  return { exactScores, correctOutcomes, goodResults: exactScores + correctOutcomes };
}
